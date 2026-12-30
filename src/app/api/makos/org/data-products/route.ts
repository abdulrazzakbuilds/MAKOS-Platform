/**
 * Organization Core API — governed data products (v0.16).
 * POST → publish a data product (policy-gated: data.product.publish).
 *        The data-steward power in the abstraction line of the demo.
 */
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { publishDataProduct } from '@/lib/makos/org/lens';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      name?: string; description?: string; deptSlug?: string; classification?: string;
      fieldsJson?: string; sourceRef?: string;
    };
    if (!body.name?.trim()) {
      return Response.json({ ok: false, error: 'Field "name" is required' }, { status: 400 });
    }
    const product = await publishDataProduct(acting.companyId, acting.employeeId, {
      name: body.name,
      description: body.description,
      deptSlug: body.deptSlug,
      classification: body.classification,
      fieldsJson: body.fieldsJson,
      sourceRef: body.sourceRef,
    });
    return Response.json({ ok: true, data: { id: product.id, slug: product.slug, name: product.name } });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
