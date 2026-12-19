import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { ApprovalStatus, UserRole } from "@innova/contracts";
import type { Database } from "./client.js";
import { users } from "./schema.js";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  approvalStatus: ApprovalStatus;
  role: UserRole;
}

export const DEFAULT_PENDING_USERS_LIMIT = 100;
export const MAX_PENDING_USERS_LIMIT = 200;

export interface UserRepository {
  findById(id: string): Promise<UserRecord | undefined>;
  findByEmail(email: string): Promise<UserRecord | undefined>;
  create(email: string, passwordHash: string): Promise<UserRecord | undefined>;
  findPending(limit?: number): Promise<Array<Pick<UserRecord, "id" | "email" | "approvalStatus">>>;
  approvePending(id: string): Promise<UserRecord | undefined>;
  rejectPending(id: string): Promise<UserRecord | undefined>;
}

const columns = {
  id: users.id,
  email: users.email,
  passwordHash: users.passwordHash,
  approvalStatus: users.approvalStatus,
  role: users.role,
};

/**
 * Single source of truth user repository for `innova_auth`.
 */
export function createUserRepository(db: Database): UserRepository {
  return {
    async findById(id) {
      const [user] = await db.select(columns).from(users).where(eq(users.id, id));
      return user;
    },
    async findByEmail(email) {
      const [user] = await db.select(columns).from(users).where(eq(users.email, email));
      return user;
    },
    async create(email, passwordHash) {
      const [user] = await db
        .insert(users)
        .values({
          id: randomUUID(),
          email,
          passwordHash,
          approvalStatus: "pending",
          role: "member",
        })
        .onConflictDoNothing({ target: users.email })
        .returning(columns);
      return user;
    },
    async findPending(limit = DEFAULT_PENDING_USERS_LIMIT) {
      const safeLimit = Number.isFinite(limit)
        ? Math.min(Math.max(1, Math.trunc(limit)), MAX_PENDING_USERS_LIMIT)
        : DEFAULT_PENDING_USERS_LIMIT;
      return db
        .select({ id: users.id, email: users.email, approvalStatus: users.approvalStatus })
        .from(users)
        .where(eq(users.approvalStatus, "pending"))
        .orderBy(asc(users.createdAt))
        .limit(safeLimit);
    },
    async approvePending(id) {
      const [user] = await db
        .update(users)
        .set({ approvalStatus: "approved", updatedAt: new Date() })
        .where(and(eq(users.id, id), eq(users.approvalStatus, "pending")))
        .returning(columns);
      return user;
    },
    async rejectPending(id) {
      const [user] = await db
        .update(users)
        .set({ approvalStatus: "rejected", updatedAt: new Date() })
        .where(and(eq(users.id, id), eq(users.approvalStatus, "pending")))
        .returning(columns);
      return user;
    },
  };
}
