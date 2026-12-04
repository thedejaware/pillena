import { MemoryRepo } from '../src/repo/memory.js';
import { runRepoContract } from './repo-contract.js';

runRepoContract('MemoryRepo', async () => ({ repo: new MemoryRepo(), cleanup: async () => {} }));
