import { seedDemoAccounts } from "./seed.js";

const { seededEmails } = await seedDemoAccounts();
if (seededEmails.length === 0) {
  process.stdout.write("Demo accounts already seeded.\n");
} else {
  process.stdout.write(`Seeded demo accounts: ${seededEmails.join(", ")}\n`);
}
