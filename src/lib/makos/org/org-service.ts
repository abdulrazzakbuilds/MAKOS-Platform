/**
 * MAKOS Organization Core - company registration, org structure, onboarding.
 *
 * Implements the uplift/onboarding sequence: register company → create admin →
 * departments → managers/employees → providers → policies → security
 * validation. Idempotent: ensureOrgBoot() seeds the default company, baseline
 * role policies and a starter department structure on first boot.
 */
import { db } from '@/lib/db';
import { CLASSIFICATION_LEVELS, ROLE_BASELINES, isPlatformRole } from './roles';

export const ONBOARDING_STEPS = [
  { key: 'company', title: 'Register Company', detail: 'Legal entity, deployment identity and license.' },
  { key: 'org', title: 'Organization Structure', detail: 'Departments, managers, teams and employees.' },
  { key: 'access', title: 'Access Control', detail: 'Roles, policies, classification and grants.' },
  { key: 'providers', title: 'Connect Business Data', detail: 'Databases and services the company runs on.' },
  { key: 'policies', title: 'Exchange & Approvals', detail: 'Cross-department request and approval rules.' },
  { key: 'validation', title: 'Security Validation', detail: 'Negative tests prove boundaries hold.' },
  { key: 'complete', title: 'Rollout', detail: 'Department activation and go-live.' },
] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]['key'];

export async function getPrimaryCompany() {
  return db.orgCompany.findFirst({ orderBy: { createdAt: 'asc' } });
}

export async function ensureOrgBoot(): Promise<{ companyId: string; seeded: boolean }> {
  const existing = await getPrimaryCompany();
  if (existing) {
    // Idempotent ensures: starter departments + baseline policies + starter
    // people survive older deployments that predate them (skip-if-exists).
    await seedRolePolicies(existing.id).catch(() => 0);
    await ensureStarterDepartments(existing.id).catch(() => 0);
    await seedStarterPeople(existing.id).catch(() => 0);
    await seedExperienceAssets(existing.id).catch(() => 0);
    return { companyId: existing.id, seeded: false };
  }

  const company = await db.orgCompany.create({
    data: {
      slug: 'marz',
      name: 'MARZ Enterprises',
      legalName: 'MARZ Enterprises & Solutions',
      industry: 'AI / Software / Knowledge industries',
      deploymentId: `dep_${Math.random().toString(36).slice(2, 10)}`,
      licenseTier: 'enterprise',
      licenseSeats: 50,
      onboardingStep: 'company',
    },
  });

  await seedRolePolicies(company.id);
  await ensureStarterDepartments(company.id);
  await seedStarterPeople(company.id);
  await seedExperienceAssets(company.id);
  await db.orgSetupEvent.create({
    data: { companyId: company.id, step: 'company', detailJson: JSON.stringify({ auto: true }) },
  });
  return { companyId: company.id, seeded: true };
}

/**
 * Role Experience assets (v0.16): the governed data products, the suspended
 * contractor persona, the demo Atlas delegation and the expired grant that
 * the probe catalog teaches with. All idempotent.
 */
export async function seedExperienceAssets(companyId: string): Promise<number> {
  let created = 0;
  const departments = await db.orgDepartment.findMany({ where: { companyId }, select: { id: true, slug: true } });
  const deptBySlug: Record<string, string> = {};
  for (const d of departments) deptBySlug[d.slug] = d.id;

  // 1. Governed data products (abstraction layer).
  const { DATA_PRODUCT_SEEDS } = await import('./lens');
  for (const seed of DATA_PRODUCT_SEEDS) {
    const exists = await db.orgDataProduct.findFirst({ where: { companyId, slug: seed.slug }, select: { id: true } });
    if (exists) continue;
    await db.orgDataProduct.create({
      data: {
        companyId,
        slug: seed.slug,
        name: seed.name,
        description: seed.description,
        sourceRef: seed.sourceRef,
        departmentId: deptBySlug[seed.deptSlug] ?? null,
        classification: seed.classification,
        fieldsJson: JSON.stringify(seed.fields),
        publishedBy: 'Omar Haddad',
        status: 'published',
      },
    });
    created++;
  }

  // 2. Suspended contractor - the lifecycle-state persona.
  const suspendedEmail = 'rana.sabbagh@marz.makos';
  const suspended = await db.orgEmployee.findFirst({ where: { companyId, email: suspendedEmail }, select: { id: true } });
  if (!suspended) {
    await db.orgEmployee.create({
      data: {
        companyId,
        email: suspendedEmail,
        fullName: 'Rana Sabbagh',
        title: 'Contract Analyst (contract ended)',
        roleKey: 'employee',
        departmentId: deptBySlug['technical'] ?? null,
        classificationCeiling: 'internal',
        status: 'suspended',
        avatarSeed: 'RS',
      },
    });
    created++;
  }

  // 3. Demo Atlas delegation - Dana's scoped agent credential.
  const dana = await db.orgEmployee.findFirst({ where: { companyId, email: 'dana.vendor@marz.makos' }, select: { id: true } });
  const atlas = await db.orgDelegatedCredential.findFirst({
    where: { companyId, agentName: 'Atlas', taskRef: 'role-experience-demo' },
    select: { id: true },
  });
  if (dana && !atlas) {
    await db.orgDelegatedCredential.create({
      data: {
        companyId,
        employeeId: dana.id,
        agentName: 'Atlas',
        taskRef: 'role-experience-demo',
        allowedToolsJson: JSON.stringify(['provider.query']),
        allowedActionsJson: JSON.stringify(['provider.query']),
        resourceScopesJson: JSON.stringify([{ type: 'datasource', key: 'vendor-catalog' }]),
        classificationCeiling: 'internal',
        maxRuntimeSec: 600,
        status: 'active',
        expiresAt: new Date(Date.now() + 90 * 24 * 3600 * 1000),
      },
    });
    created++;
  }

  // 4. Expired grant - a past-due temporary access that must no longer work.
  const expiredKey = 'market-brief-q2';
  const expired = await db.orgResourceGrant.findFirst({
    where: { companyId, resourceKey: expiredKey, expiresAt: { lt: new Date() } },
    select: { id: true },
  });
  if (dana && !expired) {
    await db.orgResourceGrant.create({
      data: {
        companyId,
        employeeId: dana.id,
        resourceType: 'document',
        resourceKey: expiredKey,
        actions: 'read',
        effect: 'allow',
        grantedByEmployeeId: null,
        purpose: 'Q2 market brief - temporary access (now expired)',
        expiresAt: new Date(Date.now() - 24 * 3600 * 1000),
      },
    });
    created++;
  }

  // 5. Company-admin oversight grant - cross-department product reads for the
  //    administrator happen through an EXPLICIT, visible, revocable grant
  //    (never a silent role power). This is the architecture teaching itself.
  const admin = await db.orgEmployee.findFirst({
    where: { companyId, roleKey: 'company_admin' },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  const oversight = admin
    ? await db.orgResourceGrant.findFirst({
        where: { companyId, employeeId: admin.id, resourceType: 'data_product', resourceKey: '*', revokedAt: null },
        select: { id: true },
      })
    : null;
  if (admin && !oversight) {
    await db.orgResourceGrant.create({
      data: {
        companyId,
        employeeId: admin.id,
        resourceType: 'data_product',
        resourceKey: '*',
        actions: 'read',
        effect: 'allow',
        purpose: 'Governance oversight - all governed products (seeded company policy)',
      },
    });
    created++;
  }
  return created;
}

/** Materialize the 8 role baselines as active ABAC rules (RBAC-in-ABAC). */
export async function seedRolePolicies(companyId: string): Promise<number> {
  let created = 0;
  for (const baseline of ROLE_BASELINES) {
    for (const rule of baseline.rules) {
      const exists = await db.orgPolicyRule.findFirst({
        where: { companyId, name: rule.name },
        select: { id: true },
      });
      if (exists) continue;
      await db.orgPolicyRule.create({
        data: {
          companyId,
          name: rule.name,
          description: `Baseline for role ${baseline.role}`,
          subjectRole: baseline.role,
          action: rule.action,
          resourceType: rule.resourceType,
          classification: rule.classification,
          effect: 'allow',
          priority: 500,
          scope: 'company',
          conditionsJson: JSON.stringify(rule.conditions ?? {}),
          status: 'active',
        },
      });
      created++;
    }
  }
  return created;
}

/** Starter departments with manager/employee structure (uplift §3/§5).
 *  v0.19 - the company's working departments are seeded alongside the
 *  operational ones, so the organization core and the workload engine
 *  describe one and the same company. */
export const STARTER_DEPARTMENTS = [
  { slug: 'executive-office', name: 'Executive Office', moduleKind: 'executive', color: 'violet', description: 'Organisation-level oversight, escalation and delegation authority.' },
  { slug: 'procurement', name: 'Procurement', moduleKind: 'procurement', color: 'amber', description: 'Vendor intelligence, purchase requests, quotations, POs and approvals.' },
  { slug: 'finance', name: 'Finance', moduleKind: 'finance', color: 'emerald', description: 'Invoice matching, payment readiness, approvals and financial review.' },
  { slug: 'receiving', name: 'Receiving & Warehouse', moduleKind: 'warehouse', color: 'teal', description: 'Receipt confirmation, goods-receipt investigation and stock accuracy.' },
  { slug: 'supplier-management', name: 'Supplier Management', moduleKind: 'supplier', color: 'sky', description: 'Supplier records, risk review and vendor follow-up.' },
  { slug: 'risk-compliance', name: 'Risk & Compliance', moduleKind: 'compliance', color: 'rose', description: 'Policy evidence, audit review and exception governance.' },
  { slug: 'it-administration', name: 'IT & MAKOS Administration', moduleKind: 'it', color: 'zinc', description: 'User setup, services, system configuration and platform governance.' },
  { slug: 'technical', name: 'Technical', moduleKind: 'technical', color: 'teal', description: 'Code repositories, documentation, development workflows and deployment.' },
  { slug: 'sales', name: 'Sales', moduleKind: 'sales', color: 'violet', description: 'CRM, lead research, proposals, pipelines and performance analysis.' },
  { slug: 'human-resources', name: 'Human Resources', moduleKind: 'hr', color: 'rose', description: 'Recruitment, onboarding, employee records, policies and training.' },
];

export async function ensureStarterDepartments(companyId: string): Promise<number> {
  let created = 0;
  for (const d of STARTER_DEPARTMENTS) {
    const exists = await db.orgDepartment.findFirst({ where: { companyId, slug: d.slug }, select: { id: true } });
    if (exists) continue;
    await db.orgDepartment.create({ data: { companyId, ...d } });
    created++;
  }
  return created;
}

/**
 * Starter org people - a company administrator, one manager and one employee
 * per starter department. Idempotent by email. The onboarding wizard can edit
 * or extend this structure; it exists so the product is operable out of the
 * box (Blueprint Phase 1: admin can initialize an organization locally).
 */
export async function seedStarterPeople(companyId: string): Promise<number> {
  let created = 0;
  const specs: Array<{
    email: string; fullName: string; title: string; roleKey: string; deptSlug?: string; asManager?: boolean;
  }> = [
    { email: 'admin@marz.makos', fullName: 'Layla Rahal', title: 'Company Administrator', roleKey: 'company_admin' },
    { email: 'sami.ops@marz.makos', fullName: 'Sami Baraka', title: 'System Administrator', roleKey: 'system_admin' },
    { email: 'omar.haddad@marz.makos', fullName: 'Omar Haddad', title: 'Head of Procurement', roleKey: 'dept_manager', deptSlug: 'procurement', asManager: true },
    { email: 'dana.vendor@marz.makos', fullName: 'Dana Salem', title: 'Vendor Analyst', roleKey: 'employee', deptSlug: 'procurement' },
    { email: 'amina.yusuf@marz.makos', fullName: 'Amina Yusuf', title: 'ML Engineer', roleKey: 'employee', deptSlug: 'technical' },
    { email: 'khalid.nasr@marz.makos', fullName: 'Khalid Nasr', title: 'Engineering Manager', roleKey: 'dept_manager', deptSlug: 'technical', asManager: true },
    { email: 'rania.kareem@marz.makos', fullName: 'Rania Kareem', title: 'Sales Manager', roleKey: 'dept_manager', deptSlug: 'sales', asManager: true },
    { email: 'tarek.leads@marz.makos', fullName: 'Tarek Fadel', title: 'Account Executive', roleKey: 'employee', deptSlug: 'sales' },
    { email: 'hiba.people@marz.makos', fullName: 'Hiba Nasser', title: 'HR Manager', roleKey: 'dept_manager', deptSlug: 'human-resources', asManager: true },
    { email: 'yara.talent@marz.makos', fullName: 'Yara Aoun', title: 'Talent Partner', roleKey: 'employee', deptSlug: 'human-resources' },
    // v0.19 - the company's working people. One company, one people list:
    // these are the same seats the workload engine knows (see
    // enterprise/persona-bridge.ts), so a seat switched once at the system
    // bar carries the same person into every surface.
    { email: 'priya.nair@marz.makos', fullName: 'Priya Nair', title: 'Procurement Analyst', roleKey: 'employee', deptSlug: 'procurement' },
    { email: 'sofia.reyes@marz.makos', fullName: 'Sofia Reyes', title: 'AP Analyst', roleKey: 'employee', deptSlug: 'finance' },
    { email: 'daniel.okafor@marz.makos', fullName: 'Daniel Okafor', title: 'Finance Approver', roleKey: 'employee', deptSlug: 'finance' },
    { email: 'hannah.vos@marz.makos', fullName: 'Hannah Vos', title: 'Receiving Coordinator', roleKey: 'employee', deptSlug: 'receiving' },
    { email: 'lars.bakker@marz.makos', fullName: 'Lars Bakker', title: 'Warehouse Lead', roleKey: 'dept_manager', deptSlug: 'receiving', asManager: true },
    { email: 'amara.diallo@marz.makos', fullName: 'Amara Diallo', title: 'Supplier Analyst', roleKey: 'employee', deptSlug: 'supplier-management' },
    { email: 'elena.petrova@marz.makos', fullName: 'Elena Petrova', title: 'Compliance Reviewer', roleKey: 'employee', deptSlug: 'risk-compliance' },
    { email: 'james.whitfield@marz.makos', fullName: 'James Whitfield', title: 'Compliance Approver', roleKey: 'employee', deptSlug: 'risk-compliance' },
    { email: 'ravi.menon@marz.makos', fullName: 'Ravi Menon', title: 'Operations Director', roleKey: 'employee', deptSlug: 'executive-office' },
  ];
  for (const spec of specs) {
    const exists = await db.orgEmployee.findFirst({ where: { companyId, email: spec.email }, select: { id: true } });
    if (exists) continue;
    let departmentId: string | null = null;
    if (spec.deptSlug) {
      const dept = await db.orgDepartment.findFirst({ where: { companyId, slug: spec.deptSlug } });
      departmentId = dept?.id ?? null;
    }
    const emp = await db.orgEmployee.create({
      data: {
        companyId,
        email: spec.email,
        fullName: spec.fullName,
        title: spec.title,
        roleKey: spec.roleKey,
        departmentId,
        classificationCeiling: spec.roleKey === 'company_admin' || spec.roleKey === 'system_admin' ? 'restricted' : 'confidential',
        avatarSeed: spec.email.slice(0, 2).toUpperCase(),
      },
    });
    created++;
    if (spec.asManager && departmentId) {
      await db.orgDepartment.update({ where: { id: departmentId }, data: { managerEmployeeId: emp.id } }).catch(() => {});
    }
  }
  return created;
}

/** Register (or update) the company profile. First call = registration. */
export async function registerCompany(input: {
  name: string;
  legalName?: string;
  industry?: string;
  licenseKey?: string;
  licenseSeats?: number;
}) {
  const existing = await getPrimaryCompany();
  const data = {
    name: input.name.trim(),
    legalName: input.legalName?.trim() || input.name.trim(),
    industry: input.industry?.trim() || '',
    ...(input.licenseKey ? { licenseKey: input.licenseKey.trim() } : {}),
    ...(input.licenseSeats ? { licenseSeats: input.licenseSeats } : {}),
    onboardingStep: 'org',
  };
  if (existing) {
    return db.orgCompany.update({ where: { id: existing.id }, data });
  }
  const slugBase = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'company';
  const company = await db.orgCompany.create({
    data: { ...data, slug: `${slugBase}-${Math.random().toString(36).slice(2, 6)}`, onboardingStep: 'org' },
  });
  await seedRolePolicies(company.id);
  await db.orgSetupEvent.create({
    data: { companyId: company.id, step: 'company', detailJson: JSON.stringify({ name: input.name }) },
  });
  return company;
}

export async function createDepartment(companyId: string, input: { name: string; moduleKind?: string; description?: string; color?: string }) {
  const slugBase = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'dept';
  let slug = slugBase;
  let n = 2;
  while (await db.orgDepartment.findFirst({ where: { companyId, slug } })) slug = `${slugBase}-${n++}`;
  const dept = await db.orgDepartment.create({
    data: {
      companyId,
      slug,
      name: input.name.trim(),
      moduleKind: input.moduleKind || 'custom',
      description: input.description?.trim() || '',
      color: input.color || 'teal',
    },
  });
  await db.orgSetupEvent.create({
    data: { companyId, step: 'org', detailJson: JSON.stringify({ created: 'department', name: dept.name, id: dept.id }) },
  });
  return dept;
}

export async function createTeam(companyId: string, departmentId: string, name: string) {
  const dept = await db.orgDepartment.findFirst({ where: { id: departmentId, companyId } });
  if (!dept) throw new Error('Department not found in this company.');
  const slugBase = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'team';
  let slug = slugBase;
  let n = 2;
  while (await db.orgTeam.findFirst({ where: { departmentId, name } })) slug = `${slugBase}-${n++}`;
  return db.orgTeam.create({ data: { departmentId, name: name.trim() } });
}

export async function createEmployee(
  companyId: string,
  input: {
    fullName: string;
    email: string;
    title?: string;
    roleKey?: string;
    departmentId?: string | null;
    teamId?: string | null;
    classificationCeiling?: string;
    phone?: string;
  }
) {
  const email = input.email.trim().toLowerCase();
  const dup = await db.orgEmployee.findFirst({ where: { companyId, email } });
  if (dup) throw new Error(`Employee with email ${email} already exists.`);
  const roleKey = input.roleKey && isPlatformRole(input.roleKey) ? input.roleKey : 'employee';
  const ceiling =
    input.classificationCeiling && (CLASSIFICATION_LEVELS as readonly string[]).includes(input.classificationCeiling)
      ? input.classificationCeiling
      : roleKey === 'company_owner' || roleKey === 'company_admin'
        ? 'restricted'
        : 'confidential';
  const employee = await db.orgEmployee.create({
    data: {
      companyId,
      email,
      fullName: input.fullName.trim(),
      title: input.title?.trim() || '',
      roleKey,
      departmentId: input.departmentId ?? null,
      teamId: input.teamId ?? null,
      classificationCeiling: ceiling,
      phone: input.phone?.trim() || '',
      avatarSeed: email.slice(0, 2).toUpperCase(),
    },
  });
  await db.orgSetupEvent.create({
    data: { companyId, step: 'org', detailJson: JSON.stringify({ created: 'employee', email, role: roleKey }) },
  });
  return employee;
}

export async function setDepartmentManager(companyId: string, departmentId: string, employeeId: string) {
  const dept = await db.orgDepartment.findFirst({ where: { id: departmentId, companyId } });
  if (!dept) throw new Error('Department not found.');
  const emp = await db.orgEmployee.findFirst({ where: { id: employeeId, companyId } });
  if (!emp) throw new Error('Employee not found.');
  if (emp.departmentId !== departmentId) throw new Error('Manager must belong to the department they manage.');
  await db.orgEmployee.update({ where: { id: employeeId }, data: { roleKey: 'dept_manager' } });
  return db.orgDepartment.update({ where: { id: departmentId }, data: { managerEmployeeId: employeeId } });
}

export async function getOrgTree(companyId: string) {
  const [departments, employees, teams] = await Promise.all([
    db.orgDepartment.findMany({ where: { companyId, status: 'active' }, orderBy: { createdAt: 'asc' } }),
    db.orgEmployee.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } }),
    db.orgTeam.findMany({ orderBy: { createdAt: 'asc' } }),
  ]);
  return {
    departments: departments.map((d) => ({
      ...d,
      manager: d.managerEmployeeId ? employees.find((e) => e.id === d.managerEmployeeId) ?? null : null,
      teams: teams.filter((t) => t.departmentId === d.id),
      employees: employees.filter((e) => e.departmentId === d.id),
    })),
    unassigned: employees.filter((e) => !e.departmentId),
    totals: {
      departments: departments.length,
      employees: employees.length,
      managers: employees.filter((e) => e.roleKey === 'dept_manager').length,
      teams: teams.length,
    },
  };
}

/**
 * Fresh setup (v0.17): tear the organization down to a clean company
 * profile and re-register it with the wizard's input. Used by the setup
 * wizard when the operator provisions a real company on a deployment
 * that still holds the demo organization. Baseline role policies are
 * re-seeded; departments, people, providers, grants, exchanges and data
 * products from the previous organization are removed. Idempotent.
 */
export async function resetOrganization(input: {
  name: string;
  legalName?: string;
  industry?: string;
  licenseKey?: string;
  licenseTier?: string;
  licenseSeats?: number;
}) {
  const company = await ensureOrgBoot();
  const id = company.companyId;
  // FK-safe teardown of everything the old organization owned.
  await db.orgNotification.deleteMany({ where: { companyId: id } });
  await db.exchangeRequest.deleteMany({ where: { companyId: id } }); // cascades ExchangeGrant
  await db.orgDelegatedCredential.deleteMany({ where: { companyId: id } });
  await db.orgResourceGrant.deleteMany({ where: { companyId: id } });
  await db.orgPolicyDecision.deleteMany({ where: { companyId: id } });
  await db.orgDataProduct.deleteMany({ where: { companyId: id } });
  await db.providerConnection.deleteMany({ where: { companyId: id } });
  await db.orgEmployee.deleteMany({ where: { companyId: id } });
  await db.orgTeam.deleteMany({ where: { departmentId: { in: (await db.orgDepartment.findMany({ where: { companyId: id }, select: { id: true } })).map((d) => d.id) } } });
  await db.orgDepartment.deleteMany({ where: { companyId: id } });
  await db.orgPolicyRule.deleteMany({ where: { companyId: id } });
  await db.orgSetupEvent.deleteMany({ where: { companyId: id } });

  // Re-register the company profile and re-seed the baseline.
  const updated = await db.orgCompany.update({
    where: { id },
    data: {
      name: input.name.trim(),
      legalName: input.legalName?.trim() || input.name.trim(),
      industry: input.industry?.trim() || '',
      ...(input.licenseKey ? { licenseKey: input.licenseKey.trim() } : {}),
      ...(input.licenseTier ? { licenseTier: input.licenseTier } : {}),
      ...(input.licenseSeats ? { licenseSeats: input.licenseSeats } : {}),
      slug: (input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'company').slice(0, 40),
      onboardingStep: 'org',
      onboardingDone: false,
    },
  });
  await seedRolePolicies(id);
  await db.orgSetupEvent.create({
    data: { companyId: id, step: 'company', detailJson: JSON.stringify({ reset: true, name: input.name }) },
  });
  return updated;
}

export async function advanceOnboarding(companyId: string, step: OnboardingStep) {
  const order = ONBOARDING_STEPS.map((s) => s.key);
  const current = await db.orgCompany.findUnique({ where: { id: companyId } });
  if (!current) throw new Error('Company not found.');
  const currentIdx = order.indexOf(current.onboardingStep as OnboardingStep);
  const nextIdx = order.indexOf(step);
  if (nextIdx > currentIdx) {
    await db.orgCompany.update({
      where: { id: companyId },
      data: { onboardingStep: step, onboardingDone: step === 'complete' ? true : current.onboardingDone },
    });
  } else if (step === 'complete') {
    await db.orgCompany.update({ where: { id: companyId }, data: { onboardingStep: 'complete', onboardingDone: true } });
  }
  await db.orgSetupEvent.create({
    data: { companyId, step, detailJson: JSON.stringify({ advanced: true, at: new Date().toISOString() }) },
  });
}

export async function getCompanyState(companyId: string) {
  const company = await db.orgCompany.findUnique({ where: { id: companyId } });
  if (!company) throw new Error('Company not found.');
  const [departments, employees, policies, grants, providers, exchanges, setupEvents] = await Promise.all([
    db.orgDepartment.count({ where: { companyId, status: 'active' } }),
    db.orgEmployee.count({ where: { companyId, status: 'active' } }),
    db.orgPolicyRule.count({ where: { companyId, status: 'active' } }),
    db.orgResourceGrant.count({ where: { companyId, revokedAt: null } }),
    db.providerConnection.count({ where: { companyId } }),
    db.exchangeRequest.count({ where: { companyId } }),
    db.orgSetupEvent.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 20 }),
  ]);
  const stepIdx = ONBOARDING_STEPS.findIndex((s) => s.key === company.onboardingStep);
  return {
    company: {
      id: company.id,
      name: company.name,
      legalName: company.legalName,
      slug: company.slug,
      industry: company.industry,
      deploymentId: company.deploymentId,
      licenseTier: company.licenseTier,
      licenseSeats: company.licenseSeats,
      licenseValidUntil: company.licenseValidUntil,
      onboardingStep: company.onboardingStep,
      onboardingDone: company.onboardingDone,
      createdAt: company.createdAt,
    },
    counts: { departments, employees, policies, grants, providers, exchanges },
    onboarding: {
      steps: ONBOARDING_STEPS,
      currentIndex: stepIdx < 0 ? 0 : stepIdx,
      done: company.onboardingDone,
    },
    recentEvents: setupEvents,
  };
}
