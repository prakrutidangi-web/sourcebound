import { hash, verify } from '@node-rs/argon2';

// The library uses Argon2id by default. These costs are the minimum in the OWASP
// Password Storage Cheat Sheet: 19 MiB of memory, 2 passes, 1 lane.
const COST = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

/** The result holds its own random salt and costs, so the costs can be raised later. */
export const hashPassword = (password: string) => hash(password, COST);

// Compared against when no account matches, so that "no such email" takes about as
// long as "wrong password". Otherwise response time would reveal who has an account.
const DUMMY_HASH = await hashPassword('no account has this password');

export async function checkPassword(
  storedHash: string | undefined,
  password: string,
): Promise<boolean> {
  const matches = await verify(storedHash ?? DUMMY_HASH, password);
  return storedHash !== undefined && matches;
}
