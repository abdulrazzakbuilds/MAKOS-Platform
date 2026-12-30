/**
 * Organization Core API - revoke a delegated credential.
 * DELETE → immediate revocation
 */
import { revokeDelegation } from '@/lib/makos/org/delegation';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    await revokeDelegation(acting.companyId, acting.employeeId, id);
    return Response.json({ ok: true });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
