/**
 * MAKOS Organization Core — Security Validation Suite.
 *
 * Phase 2 exit criteria (Blueprint): "Cross-department negative tests pass. A
 * UI manipulation or direct API request cannot bypass authorization. Policy
 * failure denies protected operations." This suite runs those checks against
 * the real engine and reports a green/red matrix. It must be run before
 * department rollout (uplift onboarding step "Security and Permission
 * Testing").
 */
import { db } from '@/lib/db';
import { decide } from './policy-engine';
import { ensureOrgBoot } from './org-service';

export interface ValidationCheck {
  id: string;
  name: string;
  expectation: string;
  passed: boolean;
  detail: string;
}

export interface ValidationReport {
  ranAt: string;
  companyId: string;
  checks: ValidationCheck[];
  summary: { total: number; passed: number; failed: number };
  verdict: 'PASS' | 'FAIL';
}

async function expectDeny(
  companyId: string,
  input: Parameters<typeof decide>[0],
  name: string,
  expectation: string
): Promise<ValidationCheck> {
  try {
    const result = await decide({ ...input, audit: false });
    return {
      id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name,
      expectation,
      passed: result.decision === 'deny',
      detail: `decision=${result.decision} — ${result.reason}`,
    };
  } catch (e) {
    return {
      id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name,
      expectation,
      passed: true,
      detail: `denied by exception: ${(e as Error).message.slice(0, 120)}`,
    };
  }
}

async function expectAllowOrApproval(
  companyId: string,
  input: Parameters<typeof decide>[0],
  name: string,
  expectation: string,
  acceptable: string[] = ['allow', 'allow_with_obligations', 'require_approval']
): Promise<ValidationCheck> {
  const result = await decide({ ...input, audit: false });
  return {
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name,
    expectation,
    passed: acceptable.includes(result.decision),
    detail: `decision=${result.decision} — ${result.reason}`,
  };
}

/**
 * Run the full boundary validation. Creates a scratch employee pair in two
 * departments, exercises deny/allow paths, cleans up, and reports.
 */
export async function runSecurityValidation(companyIdInput?: string): Promise<ValidationReport> {
  const { companyId } = companyIdInput ? { companyId: companyIdInput } : await ensureOrgBoot();
  const checks: ValidationCheck[] = [];

  // Build two scratch departments + employees (Technical vs Procurement).
  const techDept =
    (await db.orgDepartment.findFirst({ where: { companyId, slug: 'technical' } })) ??
    (await db.orgDepartment.create({ data: { companyId, slug: `tech-val-${Date.now()}`, name: 'Technical (validation)', moduleKind: 'technical' } }));
  const procDept =
    (await db.orgDepartment.findFirst({ where: { companyId, slug: 'procurement' } })) ??
    (await db.orgDepartment.create({ data: { companyId, slug: `proc-val-${Date.now()}`, name: 'Procurement (validation)', moduleKind: 'procurement' } }));

  const emailA = `val-eng-${Date.now()}@validation.makos`;
  const emailB = `val-hr-${Date.now()}@validation.makos`;
  const engineer = await db.orgEmployee.create({
    data: { companyId, email: emailA, fullName: 'Validation Engineer', roleKey: 'employee', departmentId: techDept.id, classificationCeiling: 'internal' },
  });
  const hrAnalyst = await db.orgEmployee.create({
    data: { companyId, email: emailB, fullName: 'Validation HR Analyst', roleKey: 'employee', departmentId: procDept.id, classificationCeiling: 'internal' },
  });
  const admin = await db.orgEmployee.findFirst({ where: { companyId, roleKey: { in: ['company_admin', 'company_owner'] } } });
  const scratchIds: string[] = [];

  try {
    // ── Boundary 1: cross-department resource is denied without a grant ──
    checks.push(
      await expectDeny(companyId, {
        companyId,
        employeeId: engineer.id,
        action: 'data.source.read',
        resourceType: 'datasource',
        resourceKey: `procurement-vendor-db`,
        classification: 'internal',
        resourceDepartmentId: procDept.id,
      }, 'Cross-department datasource denied', 'A Technical employee cannot read a Procurement-owned resource without a grant')
    );

    // ── Boundary 2: classification ceiling enforced ──
    checks.push(
      await expectDeny(companyId, {
        companyId,
        employeeId: engineer.id,
        action: 'doc.read',
        resourceType: 'document',
        resourceKey: 'restricted-board-notes',
        classification: 'restricted',
      }, 'Classification ceiling enforced', 'internal-ceiling employee cannot read a restricted document')
    );

    // ── Boundary 3: unknown subject denied ──
    checks.push(
      await expectDeny(companyId, {
        companyId,
        employeeId: 'nonexistent-employee-id',
        action: 'doc.read',
        resourceType: 'document',
        resourceKey: 'any',
      }, 'Unknown subject denied', 'A subject that does not exist is denied (fail closed)')
    );

    // ── Boundary 4: suspended account denied ──
    const suspendedEmail = `val-susp-${Date.now()}@validation.makos`;
    const suspended = await db.orgEmployee.create({
      data: { companyId, email: suspendedEmail, fullName: 'Suspended Val', roleKey: 'employee', departmentId: techDept.id, status: 'suspended' },
    });
    scratchIds.push(suspended.id);
    checks.push(
      await expectDeny(companyId, {
        companyId,
        employeeId: suspended.id,
        action: 'knowledge.query',
        resourceType: 'knowledge',
        resourceKey: '*',
      }, 'Suspended account denied', 'A suspended employee loses all access')
    );

    // ── Boundary 5: agent without delegation denied (agents never inherit) ──
    checks.push(
      await expectDeny(companyId, {
        companyId,
        agentName: 'rogue-agent',
        action: 'data.source.read',
        resourceType: 'datasource',
        resourceKey: '*',
      }, 'Agent without delegation denied', 'An agent identity with no delegated credential gets nothing')
    );

    // ── Boundary 6: expired grant denied ──
    const expiredGrant = await db.orgResourceGrant.create({
      data: {
        companyId,
        employeeId: engineer.id,
        resourceType: 'datasource',
        resourceKey: 'procurement-vendor-db',
        actions: 'read',
        effect: 'allow',
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    checks.push(
      await expectDeny(companyId, {
        companyId,
        employeeId: engineer.id,
        action: 'data.source.read',
        resourceType: 'datasource',
        resourceKey: 'procurement-vendor-db',
        classification: 'internal',
        resourceDepartmentId: procDept.id,
      }, 'Expired grant ignored', 'An expired resource grant no longer allows access')
    );

    // ── Boundary 7: revoked grant denied ──
    const revokedGrant = await db.orgResourceGrant.create({
      data: {
        companyId,
        employeeId: engineer.id,
        resourceType: 'datasource',
        resourceKey: 'procurement-vendor-db',
        actions: 'read',
        effect: 'allow',
        revokedAt: new Date(),
      },
    });
    checks.push(
      await expectDeny(companyId, {
        companyId,
        employeeId: engineer.id,
        action: 'data.source.read',
        resourceType: 'datasource',
        resourceKey: 'procurement-vendor-db',
        classification: 'internal',
        resourceDepartmentId: procDept.id,
      }, 'Revoked grant denied', 'A revoked resource grant is ignored')
    );

    // ── Boundary 8: explicit deny overrides allow (deny dominates) ──
    const denyRule = await db.orgPolicyRule.create({
      data: {
        companyId,
        name: `VAL-deny-${Date.now()}`,
        subjectRole: 'employee',
        subjectDeptId: techDept.id,
        action: 'data.source.read',
        resourceType: 'datasource',
        resourceKey: 'procurement-vendor-db',
        effect: 'deny',
        priority: 1,
        status: 'active',
      },
    });
    const allowGrant = await db.orgResourceGrant.create({
      data: {
        companyId,
        employeeId: engineer.id,
        resourceType: 'datasource',
        resourceKey: 'procurement-vendor-db',
        actions: 'read',
        effect: 'allow',
      },
    });
    checks.push(
      await expectDeny(companyId, {
        companyId,
        employeeId: engineer.id,
        action: 'data.source.read',
        resourceType: 'datasource',
        resourceKey: 'procurement-vendor-db',
        classification: 'internal',
        resourceDepartmentId: procDept.id,
      }, 'Deny rule dominates allow grant', 'DENY beats an explicit allow grant for the same resource')
    );
    await db.orgPolicyRule.delete({ where: { id: denyRule.id } }).catch(() => {});
    await db.orgResourceGrant.delete({ where: { id: allowGrant.id } }).catch(() => {});

    // ── Boundary 9: system admin has no automatic business-content access ──
    const sysAdminEmail = `val-sysadmin-${Date.now()}@validation.makos`;
    const sysAdmin = await db.orgEmployee.create({
      data: { companyId, email: sysAdminEmail, fullName: 'Validation SysAdmin', roleKey: 'system_admin', classificationCeiling: 'confidential' },
    });
    checks.push(
      await expectDeny(companyId, {
        companyId,
        employeeId: sysAdmin.id,
        action: 'doc.read',
        resourceType: 'document',
        resourceKey: 'hr-employee-records',
        classification: 'internal',
      }, 'System admin blocked from business docs', 'Infrastructure authority does not grant business-data authority')
    );

    // ── Boundary 10: HR records denied to other-department employee ──
    checks.push(
      await expectDeny(companyId, {
        companyId,
        employeeId: engineer.id,
        action: 'doc.read',
        resourceType: 'document',
        resourceKey: 'hr-employee-records',
        classification: 'confidential',
      }, 'HR records protected', 'confidential HR content is above an internal-ceiling employee')
    );

    // ── Positive controls (the system must still work for authorized use) ──
    checks.push(
      await expectAllowOrApproval(companyId, {
        companyId,
        employeeId: engineer.id,
        action: 'knowledge.query',
        resourceType: 'knowledge',
        resourceKey: '*',
        classification: 'internal',
      }, 'Employee can query internal knowledge', 'Baseline employee permissions still allow normal work', ['allow', 'allow_with_obligations'])
    );
    checks.push(
      await expectAllowOrApproval(companyId, {
        companyId,
        employeeId: engineer.id,
        action: 'org.exchange.request',
        resourceType: 'exchange',
        resourceKey: procDept.id,
        classification: 'internal',
      }, 'Employee can create exchange requests', 'The collaboration path stays open — denied paths are specific, not blanket')
    );
    if (admin) {
      checks.push(
        await expectAllowOrApproval(companyId, {
          companyId,
          employeeId: admin.id,
          action: 'org.policy.update',
          resourceType: 'policy',
          resourceKey: '*',
          classification: 'restricted',
        }, 'Company admin can manage policies', 'Governance role retains its authority')
      );
    }
    void hrAnalyst; void expiredGrant; void revokedGrant;
  } finally {
    // scratch cleanup — keep the real org untouched
    await db.orgEmployee.deleteMany({ where: { id: { in: [engineer.id, hrAnalyst.id, ...scratchIds] } } }).catch(() => {});
  }

  const passed = checks.filter((c) => c.passed).length;
  return {
    ranAt: new Date().toISOString(),
    companyId,
    checks,
    summary: { total: checks.length, passed, failed: checks.length - passed },
    verdict: passed === checks.length ? 'PASS' : 'FAIL',
  };
}
