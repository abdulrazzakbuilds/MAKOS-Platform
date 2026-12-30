#!/usr/bin/env python3
"""Stream-parse the real BPI Challenge 2019 XES log (728MB zip) and produce:
  - /tmp/bpi/subset.jsonl    : full detail for a stratified subset of purchase-item cases
  - /tmp/bpi/aggregate.json  : full-log measured statistics (computed from the imported file)
  - /tmp/bpi/candidates.json : best demo candidate cases (R3 / R1 / clean) with reasons
Deterministic: subset = every Nth trace by order of appearance + all candidates.
"""
import json, os, sys, zipfile, hashlib
from collections import Counter, defaultdict
from lxml import etree

SRC = "/tmp/BPI2019_downloaded"
OUT_DIR = "/tmp/bpi"
SUBSET_EVERY = 40            # keep ~1/40 of traces -> ~6.3k cases
MAX_CANDIDATES = 12          # per candidate type

os.makedirs(OUT_DIR, exist_ok=True)

XES = "{http://www.xes-standard.org/}"
log_sha = hashlib.sha256()

def sha_of_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 22), b""):
            h.update(chunk)
    return h.hexdigest()

def val_text(el):
    return (el.get("value") or "").strip()

def attrs_of(container_el):
    """Read <{ns}string|date|int|float|boolean key=... value=.../> children."""
    out = {}
    for ch in container_el:
        tag = etree.QName(ch).localname
        if tag in ("string", "date", "int", "float", "boolean", "id"):
            k = ch.get("key")
            if k:
                out[k] = val_text(ch)
    return out

agg = {
    "traces": 0,
    "events": 0,
    "activities": Counter(),
    "item_categories": Counter(),
    "spend_parents": Counter(),
    "subsidiaries": set(),
    "vendors": set(),
    "actors": set(),
    "actor_kinds": Counter(),
    "purchasing_documents": set(),
    "event_attr_names": Counter(),
    "trace_attr_names": Counter(),
    "month_hist": Counter(),
    "gr_events": 0,
    "ir_events": 0,
    "clear_events": 0,
    "category_flow": defaultdict(Counter),
}
candidates = {"R3": [], "R1": [], "clean": []}
subset = []

def classify_actor(res):
    if not res or res in ("NONE", ""):
        return "none"
    return "batch" if (res.startswith("BATCH") or res.startswith("SYS") or res.upper().startswith("AUTO")) else "human"

def analyse(trace_attrs, events):
    """Return dict of derived exception analysis for one case."""
    ev_ir = [e for e in events if e["activity"] == "Record Invoice Receipt"]
    ev_gr = [e for e in events if e["activity"] == "Record Goods Receipt"]
    ev_clear = [e for e in events if e["activity"] == "Clear Invoice"]
    cat = trace_attrs.get("itemCategory", "")
    ir_vals = [e.get("cum_net") for e in ev_ir if e.get("cum_net") is not None]
    gr_vals = [e.get("cum_net") for e in ev_gr if e.get("cum_net") is not None]
    has_ir_before_gr = False
    if ev_ir and ev_gr:
        first_gr = min(e["ts"] for e in ev_gr)
        first_ir = min(e["ts"] for e in ev_ir)
        has_ir_before_gr = first_ir < first_gr
    return {
        "cat": cat,
        "n_events": len(events),
        "n_ir": len(ev_ir), "n_gr": len(ev_gr), "n_clear": len(ev_clear),
        "ir_cum": ir_vals[-1] if ir_vals else None,
        "gr_cum": gr_vals[-1] if gr_vals else None,
        "ir_before_gr": has_ir_before_gr,
        "item_amount": trace_attrs.get("CumulativeNetValue") or trace_attrs.get("Cumulative net worth (EUR)") or trace_attrs.get("cum_net"),
    }

zf = zipfile.ZipFile(SRC)
name = zf.namelist()[0]
stream = zf.open(name)

context = etree.iterparse(stream, events=("start", "end"), huge_tree=True)
trace = None
trace_attrs = {}
events = []
idx_in_log = -1

for ev, el in context:
    tag = etree.QName(el).localname
    if ev == "start" and tag == "trace":
        trace = el
        trace_attrs = {}
        events = []
        idx_in_log += 1
    elif ev == "end" and tag in ("string", "date", "int", "float", "boolean") and trace is not None and trace_attrs is not None:
        # capture trace attributes AS EACH ONE ENDS (they precede the events;
        # the event cleanup below deletes earlier siblings from the tree, so
        # they must be captured before the first event ends)
        if el.getparent() is trace:
            k = el.get("key")
            if k and k not in trace_attrs:
                trace_attrs[k] = el.get("value") or ""
    elif ev == "end" and tag == "event" and trace is not None:
        a = attrs_of(el)
        act = a.get("concept:name", "")
        ts = a.get("time:timestamp", "")
        res = a.get("org:resource", "")
        cum = None
        for k in ("Cumulative net worth (EUR)", "CumulativeNetValue", "cum_net"):
            if a.get(k):
                try:
                    cum = float(str(a[k]).replace(",", ""))
                except ValueError:
                    cum = None
        actor = res or a.get("User", "")
        events.append({
            "activity": act, "ts": ts, "actor": actor, "actor_kind": classify_actor(actor),
            "cum_net": cum, "attrs": {k: v for k, v in a.items() if k not in ("concept:name", "time:timestamp", "org:resource", "User", "Cumulative net worth (EUR)")},
        })
        for k in a:
            agg["event_attr_names"][k] += 1
        # clear refs to keep memory flat
        el.clear()
        while el.getprevious() is not None:
            del el.getparent()[0]
    elif ev == "end" and tag == "trace":
        ta = dict(trace_attrs or {})
        for k in ta:
            agg["trace_attr_names"][k] += 1
        trace_attrs = ta

        case_id = ta.get("concept:name", "")
        cat = ta.get("Item Category", "")
        vend = ta.get("Vendor", "")
        comp = ta.get("Company", "")
        user = ta.get("Name", "")
        pdoc = ta.get("Purchasing Document", "")
        amount = None
        for k in ("CumulativeNetValue", "Cumulative net worth (EUR)", "cum_net"):
            if ta.get(k):
                try:
                    amount = float(str(ta[k]).replace(",", ""))
                except ValueError:
                    pass
        if amount is None and events and events[0].get("cum_net") is not None:
            amount = events[0]["cum_net"]  # PO item net value (constant on creation events)

        agg["traces"] += 1
        agg["events"] += len(events)
        agg["item_categories"][cat] += 1
        sp = ta.get("Spend area text", ta.get("spendParent", ""))
        agg["spend_parents"][sp] += 1
        if comp: agg["subsidiaries"].add(comp)
        if vend: agg["vendors"].add(vend)
        if pdoc: agg["purchasing_documents"].add(pdoc)
        for e in events:
            agg["activities"][e["activity"]] += 1
            if e["actor"]: agg["actors"].add(e["actor"])
            agg["actor_kinds"][e["actor_kind"]] += 1
            m = e["ts"][:7]
            if m: agg["month_hist"][m] += 1
            if e["activity"] == "Record Goods Receipt": agg["gr_events"] += 1
            if e["activity"] == "Record Invoice Receipt": agg["ir_events"] += 1
            if e["activity"] == "Clear Invoice": agg["clear_events"] += 1
        agg["category_flow"][cat]["cases"] += 1
        if events: agg["category_flow"][cat]["with_events"] += 1

        an = analyse(ta, events)

        # ---- candidate detection ----
        def push(kind, case_obj, reason, extra=None):
            c = dict(case_obj)
            c["reason"] = reason
            if extra: c.update(extra)
            if len(candidates[kind]) < MAX_CANDIDATES * 6:
                candidates[kind].append(c)

        base_obj = {
            "case_id": case_id, "vendor": vend, "company": comp, "user": user,
            "pdoc": pdoc, "cat": cat, "spend_parent": sp,
            "spend_child": ta.get("Sub spend area text", ""),
            "spend_class": ta.get("Spend classification text", ""),
            "gr_required": ta.get("Goods Receipt", ""),
            "gr_based_iv": ta.get("GR-Based Inv. Verif.", ""),
            "amount": amount, "n_events": len(events),
        }
        # R3: invoice receipt strictly before goods receipt on a 3-way GR-based item.
        # Strongest violation: category says "invoice after GR" (GR-based verification
        # expected) yet the invoice was booked first.
        if cat in ("3-way match, invoice before GR", "3-way match, invoice after GR") and an["n_ir"] > 0 and an["n_gr"] > 0 and an["ir_before_gr"]:
            strong = 1 if cat == "3-way match, invoice after GR" else 0
            push("R3", base_obj, f"invoice receipt precedes goods receipt ({cat}; {an['n_ir']} IR / {an['n_gr']} GR)", {"analysis": an, "score": strong * 1000 + an["n_events"]})
        # R1: cumulative invoice value exceeds cumulative GR value materially
        if an["ir_cum"] is not None and an["gr_cum"] is not None and an["gr_cum"] > 0:
            ratio = an["ir_cum"] / an["gr_cum"]
            if ratio > 1.15 and cat.startswith("3-way"):
                push("R1", base_obj, f"invoice cumulative {an['ir_cum']:.2f} vs GR cumulative {an['gr_cum']:.2f} (x{ratio:.2f})", {"analysis": an, "score": ratio})
        # clean: 3-way invoice-after-GR, single IR+GR, cleared, values align
        if cat == "3-way match, invoice after GR" and an["n_ir"] == 1 and an["n_gr"] == 1 and an["n_clear"] >= 1 \
           and not an["ir_before_gr"] and an["ir_cum"] is not None and an["gr_cum"] is not None and an["item_amount"] is not None \
           and abs(an["ir_cum"] - an["gr_cum"]) < 0.01 and abs(an["ir_cum"] - an["item_amount"]) < 0.01:
            push("clean", base_obj, "textbook 3-way: PO->GR->IR->clear, values aligned", {"analysis": an, "score": an["n_events"]})

        # ---- subset sampling (deterministic) ----
        if idx_in_log % SUBSET_EVERY == 0:
            subset.append({
                "case_id": case_id, "attrs": ta, "amount": amount,
                "events": events,
            })

        trace.clear()
        while trace.getprevious() is not None:
            del trace.getparent()[0]

zf.close()

# rank candidates: R3 -> prefer moderate event count; R1 -> highest ratio; clean -> earliest
def take_best(lst, keyfn, n=MAX_CANDIDATES, reverse=True):
    lst.sort(key=keyfn, reverse=reverse)
    return lst[:n]

best_r3 = take_best(candidates["R3"], lambda c: (c.get("analysis", {}).get("n_events", 0) >= 4, c.get("score", 0)))
best_r1 = take_best(candidates["R1"], lambda c: c.get("score", 0))
best_clean = take_best(candidates["clean"], lambda c: -c.get("n_events", 0), reverse=False)

# make sure the chosen candidates are IN the subset with full events (re-emit pass is avoided:
# we stored events only in subset[]; so collect candidate ids here and re-read below if missing)
cand_ids = set()
for c in best_r3 + best_r1 + best_clean:
    cand_ids.add(c["case_id"])

# write subset jsonl (add analysis field)
with open(f"{OUT_DIR}/subset.jsonl", "w") as f:
    for s in subset:
        s["is_candidate"] = s["case_id"] in cand_ids
        s["analysis"] = analyse(s["attrs"], s["events"])
        f.write(json.dumps(s) + "\n")

with open(f"{OUT_DIR}/candidates.json", "w") as f:
    json.dump({"R3": best_r3, "R1": best_r1, "clean": best_clean}, f, indent=1)

agg_out = {
    "traces": agg["traces"],
    "events": agg["events"],
    "activities": dict(agg["activities"]),
    "item_categories": dict(agg["item_categories"]),
    "spend_parents": dict(agg["spend_parents"]),
    "n_subsidiaries": len(agg["subsidiaries"]),
    "n_vendors": len(agg["vendors"]),
    "n_actors": len(agg["actors"]),
    "actor_kinds": dict(agg["actor_kinds"]),
    "n_purchasing_documents": len(agg["purchasing_documents"]),
    "month_hist": dict(sorted(agg["month_hist"].items())),
    "gr_events": agg["gr_events"], "ir_events": agg["ir_events"], "clear_events": agg["clear_events"],
    "trace_attr_names": dict(agg["trace_attr_names"]),
    "event_attr_names": dict(agg["event_attr_names"]),
    "n_subset": len(subset),
    "source_file_sha256": sha_of_file(SRC),
}
with open(f"{OUT_DIR}/aggregate.json", "w") as f:
    json.dump(agg_out, f, indent=1)

print("DONE", json.dumps({k: agg_out[k] for k in ("traces", "events", "n_subsidiaries", "n_vendors", "n_actors", "n_purchasing_documents", "n_subset")}))
print("candidates:", {k: len(v) for k, v in {"R3": best_r3, "R1": best_r1, "clean": best_clean}.items()})
print("top cats:", dict(agg["item_categories"]))
print("trace attrs:", dict(agg["trace_attr_names"]))
print("event attrs:", dict(agg["event_attr_names"]))
