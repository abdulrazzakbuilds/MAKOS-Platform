/**
 * The seeded V1 domain definition — procurement / vendor compliance (PRD §26).
 * Bounded OWL-2-RL-style subset: classes, subclassing, disjointness, object/data
 * properties with domain/range, cardinality, enums, inverses.
 */

import type { DomainDefinition } from './ontology';

export const mdrcDomainDefs: DomainDefinition = {
  key: 'procurement',
  label: 'Procurement & Vendor Compliance',
  description:
    'Vendor invoice compliance: invoices against approved purchase orders, approved supplier lists and verified goods receipts. The V1 representative deterministic domain.',
  closedWorldPredicates: [],
  classes: [
    { key: 'Invoice', label: 'Vendor Invoice' },
    { key: 'PurchaseOrder', label: 'Purchase Order' },
    { key: 'Supplier', label: 'Supplier / Vendor' },
    { key: 'Receipt', label: 'Goods Receipt' },
    { key: 'PolicyDocument', label: 'Policy Document' },
    { key: 'Claim', label: 'Evidence-derived Claim', abstract: true },
  ],
  properties: [
    // Invoice data properties
    { key: 'invoice.status', label: 'Invoice status', kind: 'data', domainClass: 'Invoice', datatype: 'enum', enumValues: ['DRAFT', 'SUBMITTED', 'PAID', 'REJECTED'], cardinality: '1' },
    { key: 'invoice.amount_minor', label: 'Invoice amount (minor units)', kind: 'data', domainClass: 'Invoice', datatype: 'integer', unit: 'INR', cardinality: '1' },
    { key: 'invoice.supplier_name', label: 'Supplier display name', kind: 'data', domainClass: 'Invoice', datatype: 'string' },
    { key: 'invoice.period', label: 'Accounting period', kind: 'data', domainClass: 'Invoice', datatype: 'string', cardinality: '1' },
    { key: 'invoice.receipt_verified', label: 'Goods receipt verified', kind: 'data', domainClass: 'Invoice', datatype: 'boolean', cardinality: '0..1' },
    // Invoice → object properties
    { key: 'invoice.supplier', label: 'billed by supplier', kind: 'object', domainClass: 'Invoice', rangeClass: 'Supplier', cardinality: '1' },
    { key: 'invoice.purchase_order', label: 'billed against purchase order', kind: 'object', domainClass: 'Invoice', rangeClass: 'PurchaseOrder', cardinality: '1' },
    // Derived compliance checks
    { key: 'invoice.compliance.amount_check', label: 'Amount vs PO balance check', kind: 'data', domainClass: 'Invoice', datatype: 'enum', enumValues: ['PASS', 'FAIL'] },
    { key: 'invoice.compliance.supplier_check', label: 'Approved supplier check', kind: 'data', domainClass: 'Invoice', datatype: 'enum', enumValues: ['PASS', 'FAIL'] },
    { key: 'invoice.compliance.receipt_check', label: 'Goods receipt check', kind: 'data', domainClass: 'Invoice', datatype: 'enum', enumValues: ['PASS', 'FAIL', 'INSUFFICIENT_EVIDENCE'] },
    { key: 'invoice.compliance.status', label: 'Overall compliance verdict', kind: 'data', domainClass: 'Invoice', datatype: 'enum', enumValues: ['PASS', 'FAIL', 'INSUFFICIENT_EVIDENCE'] },
    // PurchaseOrder
    { key: 'purchase_order.status', label: 'PO status', kind: 'data', domainClass: 'PurchaseOrder', datatype: 'enum', enumValues: ['DRAFT', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'], cardinality: '1' },
    { key: 'purchase_order.remaining_amount_minor', label: 'Remaining PO balance (minor units)', kind: 'data', domainClass: 'PurchaseOrder', datatype: 'integer', unit: 'INR', cardinality: '1' },
    // Supplier
    { key: 'supplier.name', label: 'Legal name', kind: 'data', domainClass: 'Supplier', datatype: 'string', cardinality: '1' },
    { key: 'supplier.approved', label: 'On approved vendor list', kind: 'data', domainClass: 'Supplier', datatype: 'boolean', cardinality: '1' },
    // Receipt
    { key: 'receipt.verified', label: 'Receipt verified', kind: 'data', domainClass: 'Receipt', datatype: 'boolean', cardinality: '1' },
    // PolicyDocument
    { key: 'policy.effective_rules', label: 'Effective rule count', kind: 'data', domainClass: 'PolicyDocument', datatype: 'integer', cardinality: '1' },
  ],
};
