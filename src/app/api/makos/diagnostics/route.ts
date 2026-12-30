/**
 * MAKOS System Diagnostics — check manifest.
 * GET /api/makos/diagnostics → the static checklist the UI pre-renders.
 */
import { NextResponse } from 'next/server';
import { CHECKS } from './run/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const manifest = CHECKS.map(({ id, name, plane }) => ({ id, name, plane }));
  return NextResponse.json({ checks: manifest });
}
