import { seedSuperRag } from '@/lib/makos/venus/superrag-bootstrap';

async function main() {
  try {
    const result = await seedSuperRag();
    console.log('seedSuperRag OK:', JSON.stringify(result));
  } catch (err) {
    console.error('seedSuperRag FAILED:', err instanceof Error ? err.stack : err);
  }
}
main();
