import "dotenv/config";
import prisma from "../src/config/prisma.js";
import bcrypt from "bcryptjs";

const { ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;

async function main() {
  try {
    if (!ADMIN_NAME?.trim() || !ADMIN_EMAIL?.trim() || !ADMIN_PASSWORD) {
      throw new Error(
        "ADMIN_NAME, ADMIN_EMAIL, and ADMIN_PASSWORD are required",
      );
    }

    const email = ADMIN_EMAIL.trim().toLowerCase();

    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      throw new Error("An account with this email already exists");
    }

    const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 12);

    const admin = await prisma.user.create({
      data: {
        name: ADMIN_NAME.trim(),
        email,
        passwordHash,
        role: "ADMIN",
      },
    });

    console.log(`Admin account created successfully: ${admin.email}`);
  } catch (error) {
    console.error("Failed to create admin:", error.message);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

await main();
