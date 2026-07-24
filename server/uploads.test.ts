import 'dotenv/config';
import { describe, expect, it, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { getSupabaseAdmin } from "./lib/supabase";

describe("uploads router", () => {
  const supabase = getSupabaseAdmin();
  const tenant1Id = randomUUID();
  const tenant2Id = randomUUID();
  let user1: NonNullable<TrpcContext["user"]>;
  let user2: NonNullable<TrpcContext["user"]>;

  function createAuthContext(user: NonNullable<TrpcContext["user"]>): TrpcContext {
    return {
      user,
      req: { protocol: "https", headers: {} } as TrpcContext["req"],
      res: {} as TrpcContext["res"],
    };
  }

  beforeAll(async () => {
    const now = new Date().toISOString();
    await supabase.from('tenants').insert([
      { id: tenant1Id, name: 'Uploads Test Tenant 1', plan: 'trial', created_at: now, updated_at: now },
      { id: tenant2Id, name: 'Uploads Test Tenant 2', plan: 'trial', created_at: now, updated_at: now },
    ]);

    const { data: auth1 } = await supabase.auth.admin.createUser({ email: `uploads1-${tenant1Id}@test.local`, email_confirm: true });
    const { data: auth2 } = await supabase.auth.admin.createUser({ email: `uploads2-${tenant2Id}@test.local`, email_confirm: true });
    if (!auth1.user || !auth2.user) throw new Error('Failed to create test auth users');

    user1 = { id: auth1.user.id, tenantId: tenant1Id, email: auth1.user.email!, role: 'admin', name: 'Uploads Test User 1' };
    user2 = { id: auth2.user.id, tenantId: tenant2Id, email: auth2.user.email!, role: 'admin', name: 'Uploads Test User 2' };

    await supabase.from('users').insert([
      { id: user1.id, tenant_id: tenant1Id, email: user1.email, role: 'admin', created_at: now, updated_at: now },
      { id: user2.id, tenant_id: tenant2Id, email: user2.email, role: 'admin', created_at: now, updated_at: now },
    ]);
  });

  afterAll(async () => {
    await supabase.from('loops').delete().in('tenant_id', [tenant1Id, tenant2Id]);
    await supabase.from('uploads').delete().in('tenant_id', [tenant1Id, tenant2Id]);
    await supabase.from('users').delete().in('tenant_id', [tenant1Id, tenant2Id]);
    await supabase.from('tenants').delete().in('id', [tenant1Id, tenant2Id]);
    await supabase.auth.admin.deleteUser(user1.id);
    await supabase.auth.admin.deleteUser(user2.id);
  });

  beforeEach(async () => {
    await supabase.from('loops').delete().in('tenant_id', [tenant1Id, tenant2Id]);
    await supabase.from('uploads').delete().in('tenant_id', [tenant1Id, tenant2Id]);
  });

  it("creates an upload with transactions", async () => {
    const caller = appRouter.createCaller(createAuthContext(user1));

    const sampleTransactions = [
      { loopId: "loop-123", loopName: "123 Main St", loopStatus: "Active", price: 500000, agents: "John Doe", city: "Austin", state: "TX" },
      { loopId: "loop-456", loopName: "456 Oak Ave", loopStatus: "Closed", price: 750000, agents: "Jane Smith", city: "Dallas", state: "TX" },
    ];

    const result = await caller.uploads.create({ fileName: "test-upload.csv", transactions: sampleTransactions });

    expect(result.uploadId).toBeTypeOf("string");
    expect(result.recordCount).toBe(2);
  });

  it("retrieves all uploads for a tenant", async () => {
    const caller = appRouter.createCaller(createAuthContext(user1));

    await caller.uploads.create({ fileName: "upload1.csv", transactions: [{ loopId: "1", loopName: "Property 1", price: 100000 }] });
    await caller.uploads.create({ fileName: "upload2.csv", transactions: [{ loopId: "2", loopName: "Property 2", price: 200000 }] });

    const uploadList = await caller.uploads.list();

    expect(uploadList).toHaveLength(2);
    const fileNames = uploadList.map((u: any) => u.file_name).sort();
    expect(fileNames).toEqual(["upload1.csv", "upload2.csv"]);
  });

  it("retrieves transactions for a specific upload", async () => {
    const caller = appRouter.createCaller(createAuthContext(user1));

    const sampleTransactions = [
      { loopId: "loop-789", loopName: "789 Pine St", loopStatus: "Under Contract", price: 600000, agents: "Bob Johnson", city: "Houston", state: "TX" },
    ];

    const createResult = await caller.uploads.create({ fileName: "test-transactions.csv", transactions: sampleTransactions });
    const retrievedTransactions = await caller.uploads.getTransactions({ uploadId: createResult.uploadId });

    expect(retrievedTransactions).toHaveLength(1);
    expect(retrievedTransactions[0].loopId).toBe("loop-789");
    expect(retrievedTransactions[0].loopName).toBe("789 Pine St");
    expect(retrievedTransactions[0].price).toBe(600000);
  });

  it("deletes an upload and its transactions", async () => {
    const caller = appRouter.createCaller(createAuthContext(user1));

    await caller.uploads.create({ fileName: "to-delete.csv", transactions: [{ loopId: "delete-1", loopName: "Delete Property", price: 100000 }] });

    const uploadsBeforeDelete = await caller.uploads.list();
    expect(uploadsBeforeDelete).toHaveLength(1);

    await caller.uploads.delete({ uploadId: (uploadsBeforeDelete[0] as any).id });

    const uploadsAfterDelete = await caller.uploads.list();
    expect(uploadsAfterDelete).toHaveLength(0);
  });

  it("prevents accessing another tenant's uploads", async () => {
    const caller1 = appRouter.createCaller(createAuthContext(user1));
    const createResult = await caller1.uploads.create({
      fileName: "tenant1-upload.csv",
      transactions: [{ loopId: "tenant1-1", loopName: "Tenant 1 Property", price: 100000 }],
    });

    const caller2 = appRouter.createCaller(createAuthContext(user2));
    await expect(
      caller2.uploads.getTransactions({ uploadId: createResult.uploadId })
    ).rejects.toThrow();
  });

  it("handles empty transaction arrays", async () => {
    const caller = appRouter.createCaller(createAuthContext(user1));

    const result = await caller.uploads.create({ fileName: "empty-upload.csv", transactions: [] });
    expect(result.recordCount).toBe(0);

    const retrievedTransactions = await caller.uploads.getTransactions({ uploadId: result.uploadId });
    expect(retrievedTransactions).toHaveLength(0);
  });
});
