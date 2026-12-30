'use client';

/**
 * /gateway — the door between the site and the console. Two ways in:
 * provision your own company, or walk the pre-built demo company.
 */
import { GatewayChoice } from '@/components/makos/gateway/gateway-choice';

export default function GatewayPage() {
  return <GatewayChoice />;
}
