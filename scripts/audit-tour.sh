#!/usr/bin/env bash
# Final v0.14 audit tour — visit every surface in BOTH themes, screenshot,
# then flag near-black anomalies in bright mode (light surfaces must be light).
set -u
cd /home/z/my-project
mkdir -p qa/final
OUT=qa/final

# Rail button labels (aria names from the nav) in tour order
SURFACES=(
  "Overview|home"
  "Command Center|command"
  "AI HQ|hq"
  "Missions|missions"
  "Agents|assistants"
  "Actions|action"
  "Workflows|workflows"
  "Skills|skills"
  "Knowledge|knowledge"
  "Reasoning Core|reasoning"
  "Context Engine|context"
  "Data Studio|data"
  "Models|runtime"
  "Organization|org"
  "System|system"
)

tour () {
  local theme="$1"
  agent-browser eval "localStorage.setItem('makos.deckTheme','$theme');location.reload()" > /dev/null
  sleep 7
  for entry in "${SURFACES[@]}"; do
    label="${entry%%|*}"; slug="${entry##*|}"
    if [ "$slug" = "home" ]; then
      # back to overview via the MAKOS orbital mark button
      agent-browser find text "MAKOS" click > /dev/null 2>&1 || true
    else
      agent-browser find role button click --name "$label" > /dev/null 2>&1 || true
    fi
    sleep 3.5
    agent-browser screenshot "$OUT/$theme-$slug.png" > /dev/null
    echo "shot $theme-$slug"
  done
}

tour bright
tour dark
echo "TOUR DONE"
