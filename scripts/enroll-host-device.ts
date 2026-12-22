import "reflect-metadata";
import { eq } from "drizzle-orm";
import { bootstrapPersistentVaultKey, db, getSqliteFilePath, users } from "../packages/database/src/index.js";
import { MyShellStore } from "../apps/api/src/store/myshell.store.js";
import { HostDeviceService } from "../apps/api/src/devices/host-device.service.js";

async function main() {
  bootstrapPersistentVaultKey(getSqliteFilePath());
  const admins = await db.select().from(users).where(eq(users.role, "admin")).limit(1);
  if (!admins[0]) {
    console.error("No admin user found in SQLite. Create an admin account first.");
    process.exit(1);
  }
  const store = new MyShellStore();
  const hostSvc = new HostDeviceService(store);
  const res = await hostSvc.enrollHostDevice(
    { uid: admins[0].uid, isAdmin: true },
    { connectTunnel: false },
  );
  console.log(
    JSON.stringify(
      {
        ok: true,
        reconnected: res.reconnected,
        ownerUid: admins[0].uid,
        device: {
          id: res.device.id,
          name: res.device.name,
          hostname: res.device.hostname,
          platform: res.device.platform,
          region: res.device.region,
          status: res.device.status,
          agentVersion: res.device.agentVersion,
          policyMode: res.device.policy.mode,
          metrics: res.device.metrics,
        },
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error("Host device enrollment failed:", err);
  process.exit(1);
});
