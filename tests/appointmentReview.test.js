import test, { after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import prisma from "../src/config/prisma.js";
import app from "../src/app.js";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { localDateTimeToUtc } from "../src/utils/timezone.js";

const prefix = "integration-test-review-";
const passwordHash = await bcrypt.hash("password123", 12);

// Fixed dates keep these tests independent of the time of day they run.
const futureDate = "2027-01-02"; // Saturday, in the future
const pastDate = "2026-01-03"; // Saturday, in the past

async function createUser(role) {
  return prisma.user.create({
    data: {
      name: `Review ${role}`,
      email: `${prefix}${randomUUID()}@example.com`,
      passwordHash,
      role,
    },
  });
}

function token(user) {
  return jwt.sign(
    { sub: String(user.id), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );
}

function auth(method, path, user) {
  return request(app)
    [method](path)
    .set("Authorization", `Bearer ${token(user)}`);
}

async function createFixture() {
  const patient = await createUser("PATIENT");
  const doctor = await createUser("DOCTOR");
  const receptionist = await createUser("RECEPTIONIST");

  await prisma.doctorSchedule.create({
    data: {
      doctorId: doctor.id,
      dayOfWeek: "SATURDAY",
      startTime: "09:00",
      endTime: "11:00",
    },
  });

  return { patient, doctor, receptionist };
}

async function createAppointment(
  patientId,
  doctorId,
  {
    date = futureDate,
    startTime = "09:00",
    endTime = "09:30",
    status = "REQUESTED",
  } = {},
) {
  return prisma.appointment.create({
    data: {
      patientId,
      doctorId,
      startTime: localDateTimeToUtc(date, startTime),
      endTime: localDateTimeToUtc(date, endTime),
      status,
    },
  });
}

async function statusOf(appointmentId) {
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    select: { status: true },
  });
  return appointment.status;
}

after(async () => {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: prefix } },
    select: { id: true },
  });

  const userIds = users.map(user => user.id);

  if (userIds.length) {
    const appointments = await prisma.appointment.findMany({
      where: {
        OR: [{ patientId: { in: userIds } }, { doctorId: { in: userIds } }],
      },
      select: { id: true },
    });

    const appointmentIds = appointments.map(item => item.id);

    if (appointmentIds.length) {
      await prisma.consultation.deleteMany({
        where: { appointmentId: { in: appointmentIds } },
      });

      await prisma.rescheduleRequest.deleteMany({
        where: { appointmentId: { in: appointmentIds } },
      });

      await prisma.appointment.deleteMany({
        where: { id: { in: appointmentIds } },
      });
    }

    await prisma.doctorSchedule.deleteMany({
      where: { doctorId: { in: userIds } },
    });

    await prisma.scheduleException.deleteMany({
      where: { doctorId: { in: userIds } },
    });

    await prisma.user.deleteMany({
      where: { id: { in: userIds } },
    });
  }

  await prisma.$disconnect();
});

// --------------------------------------------------
// CONFIRM
// --------------------------------------------------

test("doctor can confirm their own requested appointment", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/confirm`,
    doctor,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "success");
  assert.equal(response.body.data.id, appointment.id);
  assert.equal(response.body.data.status, "CONFIRMED");
  assert.equal(await statusOf(appointment.id), "CONFIRMED");
});

test("receptionist can confirm any requested appointment", async () => {
  const { patient, doctor, receptionist } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/confirm`,
    receptionist,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "CONFIRMED");
  assert.equal(await statusOf(appointment.id), "CONFIRMED");
});

test("doctor cannot confirm another doctor's appointment", async () => {
  const { patient, doctor } = await createFixture();
  const otherDoctor = await createUser("DOCTOR");
  const appointment = await createAppointment(patient.id, doctor.id);

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/confirm`,
    otherDoctor,
  );

  assert.equal(response.status, 404);
  assert.equal(await statusOf(appointment.id), "REQUESTED");
});

test("patient cannot confirm an appointment", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/confirm`,
    patient,
  );

  assert.equal(response.status, 403);
  assert.equal(await statusOf(appointment.id), "REQUESTED");
});

test("confirming requires authentication", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);

  const response = await request(app).patch(
    `/api/appointments/${appointment.id}/confirm`,
  );

  assert.equal(response.status, 401);
  assert.equal(await statusOf(appointment.id), "REQUESTED");
});

test("cannot confirm an appointment that is not requested", async () => {
  const { patient, doctor } = await createFixture();

  for (const status of ["CONFIRMED", "CANCELLED", "DECLINED", "COMPLETED"]) {
    const appointment = await createAppointment(patient.id, doctor.id, {
      startTime: "10:10",
      endTime: "10:40",
      status,
    });

    const response = await auth(
      "patch",
      `/api/appointments/${appointment.id}/confirm`,
      doctor,
    );

    assert.equal(response.status, 409, `status ${status} should be rejected`);
    assert.equal(await statusOf(appointment.id), status);

    // Free the slot so the next iteration can reuse the same time.
    await prisma.appointment.delete({ where: { id: appointment.id } });
  }
});

test("cannot confirm an appointment whose time has passed", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id, {
    date: pastDate,
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/confirm`,
    doctor,
  );

  assert.equal(response.status, 409);
  assert.equal(await statusOf(appointment.id), "REQUESTED");
});

test("confirm rejects an invalid appointment id", async () => {
  const { doctor } = await createFixture();

  const response = await auth(
    "patch",
    "/api/appointments/not-a-number/confirm",
    doctor,
  );

  assert.equal(response.status, 400);
});

test("confirm returns 404 for an appointment that does not exist", async () => {
  const { doctor } = await createFixture();

  const response = await auth(
    "patch",
    "/api/appointments/2147483647/confirm",
    doctor,
  );

  assert.equal(response.status, 404);
});

// --------------------------------------------------
// DECLINE
// --------------------------------------------------

test("doctor can decline their own requested appointment", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/decline`,
    doctor,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "DECLINED");
  assert.equal(await statusOf(appointment.id), "DECLINED");
});

test("receptionist can decline any requested appointment", async () => {
  const { patient, doctor, receptionist } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/decline`,
    receptionist,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "DECLINED");
});

test("declining an appointment frees its slot", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);

  const slotsPath = `/api/doctors/${doctor.id}/slots?date=${futureDate}`;

  const slotsBefore = await request(app).get(slotsPath);
  assert.equal(slotsBefore.status, 200);
  assert.ok(
    !slotsBefore.body.data.some(slot => slot.startTime === "09:00"),
    "slot should be taken while the appointment is requested",
  );

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/decline`,
    doctor,
  );
  assert.equal(response.status, 200);

  const slotsAfter = await request(app).get(slotsPath);
  assert.equal(slotsAfter.status, 200);
  assert.ok(
    slotsAfter.body.data.some(slot => slot.startTime === "09:00"),
    "slot should be open again after the appointment is declined",
  );
});

test("cannot decline an appointment that is already confirmed", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/decline`,
    doctor,
  );

  assert.equal(response.status, 409);
  assert.equal(await statusOf(appointment.id), "CONFIRMED");
});

test("doctor cannot decline another doctor's appointment", async () => {
  const { patient, doctor } = await createFixture();
  const otherDoctor = await createUser("DOCTOR");
  const appointment = await createAppointment(patient.id, doctor.id);

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/decline`,
    otherDoctor,
  );

  assert.equal(response.status, 404);
  assert.equal(await statusOf(appointment.id), "REQUESTED");
});

test("patient cannot decline an appointment", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/decline`,
    patient,
  );

  assert.equal(response.status, 403);
  assert.equal(await statusOf(appointment.id), "REQUESTED");
});

// --------------------------------------------------
// NO-SHOW
// --------------------------------------------------

test("doctor can mark a past confirmed appointment as no-show", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id, {
    date: pastDate,
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/no-show`,
    doctor,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "NO_SHOW");
  assert.equal(await statusOf(appointment.id), "NO_SHOW");
});

test("receptionist can mark a past confirmed appointment as no-show", async () => {
  const { patient, doctor, receptionist } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id, {
    date: pastDate,
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/no-show`,
    receptionist,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "NO_SHOW");
});

test("cannot mark a future appointment as no-show", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id, {
    date: futureDate,
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/no-show`,
    doctor,
  );

  assert.equal(response.status, 409);
  assert.equal(await statusOf(appointment.id), "CONFIRMED");
});

test("cannot mark an appointment as no-show unless it is confirmed", async () => {
  const { patient, doctor } = await createFixture();

  for (const status of ["REQUESTED", "CHECKED_IN", "COMPLETED", "CANCELLED"]) {
    const appointment = await createAppointment(patient.id, doctor.id, {
      date: pastDate,
      startTime: "10:10",
      endTime: "10:40",
      status,
    });

    const response = await auth(
      "patch",
      `/api/appointments/${appointment.id}/no-show`,
      doctor,
    );

    assert.equal(response.status, 409, `status ${status} should be rejected`);
    assert.equal(await statusOf(appointment.id), status);

    await prisma.appointment.delete({ where: { id: appointment.id } });
  }
});

test("doctor cannot mark another doctor's appointment as no-show", async () => {
  const { patient, doctor } = await createFixture();
  const otherDoctor = await createUser("DOCTOR");
  const appointment = await createAppointment(patient.id, doctor.id, {
    date: pastDate,
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/no-show`,
    otherDoctor,
  );

  assert.equal(response.status, 404);
  assert.equal(await statusOf(appointment.id), "CONFIRMED");
});

test("patient cannot mark an appointment as no-show", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id, {
    date: pastDate,
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/no-show`,
    patient,
  );

  assert.equal(response.status, 403);
  assert.equal(await statusOf(appointment.id), "CONFIRMED");
});

test("only one concurrent status transition can succeed", async () => {
  const { patient, doctor, receptionist } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);

  const [confirmResponse, declineResponse] = await Promise.all([
    auth("patch", `/api/appointments/${appointment.id}/confirm`, doctor),
    auth("patch", `/api/appointments/${appointment.id}/decline`, receptionist),
  ]);

  const statuses = [confirmResponse.status, declineResponse.status].sort(
    (a, b) => a - b,
  );
  assert.deepEqual(statuses, [200, 409]);

  // The final status must match whichever request won.
  const expectedStatus =
    confirmResponse.status === 200 ? "CONFIRMED" : "DECLINED";
  assert.equal(await statusOf(appointment.id), expectedStatus);
});
