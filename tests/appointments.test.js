import test, { after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import prisma from "../src/config/prisma.js";
import app from "../src/app.js";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { localDateTimeToUtc } from "../src/utils/timezone.js";

const testDate = "2027-01-02";
const testPassword = "password123";

const appointmentStart = "09:00";
const appointmentEnd = "09:30";
const availableRescheduleTime = "10:10";

async function createTestUser(role) {
  const passwordHash = await bcrypt.hash(testPassword, 12);

  return prisma.user.create({
    data: {
      name: `Integration Test ${role}`,
      email: `integration-test-appointment-${randomUUID()}@example.com`,
      passwordHash,
      role,
    },
  });
}

async function createTestDoctor() {
  const doctor = await createTestUser("DOCTOR");

  await prisma.doctorSchedule.create({
    data: {
      doctorId: doctor.id,
      dayOfWeek: "SATURDAY",
      startTime: "09:00",
      endTime: "11:00",
    },
  });

  return doctor;
}

async function createFixture() {
  const patient = await createTestUser("PATIENT");
  const doctor = await createTestDoctor();

  return {
    patient,
    doctor,
    token: createToken(patient),
  };
}

function createToken(user) {
  return jwt.sign(
    {
      sub: String(user.id),
      role: user.role,
    },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );
}

async function createTestAppointment(
  patientId,
  doctorId,
  {
    startTime = appointmentStart,
    endTime = appointmentEnd,
    status = "REQUESTED",
  } = {},
) {
  return prisma.appointment.create({
    data: {
      patientId,
      doctorId,
      startTime: localDateTimeToUtc(testDate, startTime),
      endTime: localDateTimeToUtc(testDate, endTime),
      status,
    },
  });
}

async function createTestRescheduleRequest(appointmentId) {
  return prisma.rescheduleRequest.create({
    data: {
      appointmentId,
      requestedStartTime: localDateTimeToUtc(testDate, availableRescheduleTime),
      requestedEndTime: localDateTimeToUtc(testDate, "10:40"),
      status: "PENDING",
    },
  });
}

function authenticatedRequest(method, url, token) {
  return request(app)[method](url).set("Authorization", `Bearer ${token}`);
}

after(async () => {
  const testUsers = await prisma.user.findMany({
    where: {
      email: {
        startsWith: "integration-test-",
      },
    },
    select: {
      id: true,
    },
  });

  const userIds = testUsers.map(user => user.id);

  if (userIds.length > 0) {
    const appointments = await prisma.appointment.findMany({
      where: {
        OR: [{ patientId: { in: userIds } }, { doctorId: { in: userIds } }],
      },
      select: { id: true },
    });

    const appointmentIds = appointments.map(appointment => appointment.id);

    if (appointmentIds.length > 0) {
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
// BOOKING
// --------------------------------------------------

test("should allow a patient to book an available slot", async () => {
  const { patient, doctor, token } = await createFixture();

  const response = await authenticatedRequest(
    "post",
    "/api/appointments",
    token,
  ).send({
    doctorId: doctor.id,
    date: testDate,
    startTime: appointmentStart,
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.status, "success");

  const appointment = response.body.data;

  assert.equal(appointment.patientId, patient.id);
  assert.equal(appointment.doctorId, doctor.id);
  assert.equal(appointment.status, "REQUESTED");

  assert.equal(
    new Date(appointment.startTime).getTime(),
    localDateTimeToUtc(testDate, appointmentStart).getTime(),
  );

  assert.equal(
    new Date(appointment.endTime).getTime(),
    localDateTimeToUtc(testDate, appointmentEnd).getTime(),
  );

  const savedAppointment = await prisma.appointment.findUnique({
    where: { id: appointment.id },
  });

  assert.ok(savedAppointment);
  assert.equal(savedAppointment.patientId, patient.id);
});

test("should reject booking with an invalid doctor ID", async () => {
  const { token } = await createFixture();

  const response = await authenticatedRequest(
    "post",
    "/api/appointments",
    token,
  ).send({
    doctorId: -1,
    date: testDate,
    startTime: appointmentStart,
  });

  assert.equal(response.status, 400);
});

test("should reject booking with an invalid date", async () => {
  const { doctor, token } = await createFixture();

  const response = await authenticatedRequest(
    "post",
    "/api/appointments",
    token,
  ).send({
    doctorId: doctor.id,
    date: "2027-02-30",
    startTime: appointmentStart,
  });

  assert.equal(response.status, 400);
});

test("should reject booking with an invalid start time", async () => {
  const { doctor, token } = await createFixture();

  const response = await authenticatedRequest(
    "post",
    "/api/appointments",
    token,
  ).send({
    doctorId: doctor.id,
    date: testDate,
    startTime: "25:00",
  });

  assert.equal(response.status, 400);
});

test("should return 404 when the doctor does not exist", async () => {
  const { token } = await createFixture();

  const response = await authenticatedRequest(
    "post",
    "/api/appointments",
    token,
  ).send({
    doctorId: 99999999,
    date: testDate,
    startTime: appointmentStart,
  });

  assert.equal(response.status, 404);
});

test("should reject booking outside the doctor's working hours", async () => {
  const { doctor, token } = await createFixture();

  const response = await authenticatedRequest(
    "post",
    "/api/appointments",
    token,
  ).send({
    doctorId: doctor.id,
    date: testDate,
    startTime: "12:00",
  });

  assert.equal(response.status, 409);
});

test("should reject booking a slot that is already booked", async () => {
  const { patient, doctor, token } = await createFixture();

  await createTestAppointment(patient.id, doctor.id);

  const response = await authenticatedRequest(
    "post",
    "/api/appointments",
    token,
  ).send({
    doctorId: doctor.id,
    date: testDate,
    startTime: appointmentStart,
  });

  assert.equal(response.status, 409);
});

test("should reject booking without authentication", async () => {
  const { doctor } = await createFixture();

  const response = await request(app).post("/api/appointments").send({
    doctorId: doctor.id,
    date: testDate,
    startTime: appointmentStart,
  });

  assert.equal(response.status, 401);
});

test("should forbid a doctor from booking an appointment as a patient", async () => {
  const doctor = await createTestDoctor();
  const token = createToken(doctor);

  const response = await authenticatedRequest(
    "post",
    "/api/appointments",
    token,
  ).send({
    doctorId: doctor.id,
    date: testDate,
    startTime: appointmentStart,
  });

  assert.equal(response.status, 403);
});

// --------------------------------------------------
// LIST APPOINTMENTS
// --------------------------------------------------

test("should return only the authenticated patient's appointments", async () => {
  const firstFixture = await createFixture();
  const secondFixture = await createFixture();

  await createTestAppointment(firstFixture.patient.id, firstFixture.doctor.id);

  await createTestAppointment(
    secondFixture.patient.id,
    secondFixture.doctor.id,
  );

  const response = await authenticatedRequest(
    "get",
    "/api/appointments",
    firstFixture.token,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "success");
  assert.equal(response.body.data.length, 1);
  assert.equal(response.body.data[0].doctor.id, firstFixture.doctor.id);
});

test("should return an empty array when the patient has no appointments", async () => {
  const { token } = await createFixture();

  const response = await authenticatedRequest(
    "get",
    "/api/appointments",
    token,
  );

  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data, []);
});

// --------------------------------------------------
// GET APPOINTMENT BY ID
// --------------------------------------------------

test("should return an appointment belonging to the patient", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id);

  const response = await authenticatedRequest(
    "get",
    `/api/appointments/${appointment.id}`,
    token,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.id, appointment.id);
  assert.equal(response.body.data.doctor.id, doctor.id);
});

test("should return 404 when another patient requests the appointment", async () => {
  const firstFixture = await createFixture();
  const secondFixture = await createFixture();

  const appointment = await createTestAppointment(
    firstFixture.patient.id,
    firstFixture.doctor.id,
  );

  const response = await authenticatedRequest(
    "get",
    `/api/appointments/${appointment.id}`,
    secondFixture.token,
  );

  assert.equal(response.status, 404);
});

test("should return 404 when the appointment does not exist", async () => {
  const { token } = await createFixture();

  const response = await authenticatedRequest(
    "get",
    "/api/appointments/99999999",
    token,
  );

  assert.equal(response.status, 404);
});

test("should reject an invalid appointment ID", async () => {
  const { token } = await createFixture();

  const response = await authenticatedRequest(
    "get",
    "/api/appointments/abc",
    token,
  );

  assert.equal(response.status, 400);
});

// --------------------------------------------------
// CANCELLATION
// --------------------------------------------------

test("should allow a patient to cancel a REQUESTED appointment", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id);

  const response = await authenticatedRequest(
    "patch",
    `/api/appointments/${appointment.id}/cancel`,
    token,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "CANCELLED");

  const savedAppointment = await prisma.appointment.findUnique({
    where: { id: appointment.id },
  });

  assert.equal(savedAppointment.status, "CANCELLED");
});

test("should allow a patient to cancel a CONFIRMED appointment", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id, {
    status: "CONFIRMED",
  });

  const response = await authenticatedRequest(
    "patch",
    `/api/appointments/${appointment.id}/cancel`,
    token,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "CANCELLED");
});

test("should reject cancellation with an invalid appointment ID", async () => {
  const { token } = await createFixture();

  const response = await authenticatedRequest(
    "patch",
    "/api/appointments/abc/cancel",
    token,
  );

  assert.equal(response.status, 400);
});

test("should return 404 when cancelling a nonexistent appointment", async () => {
  const { token } = await createFixture();

  const response = await authenticatedRequest(
    "patch",
    "/api/appointments/99999999/cancel",
    token,
  );

  assert.equal(response.status, 404);
});

test("should return 404 when another patient tries to cancel an appointment", async () => {
  const firstFixture = await createFixture();
  const secondFixture = await createFixture();

  const appointment = await createTestAppointment(
    firstFixture.patient.id,
    firstFixture.doctor.id,
  );

  const response = await authenticatedRequest(
    "patch",
    `/api/appointments/${appointment.id}/cancel`,
    secondFixture.token,
  );

  assert.equal(response.status, 404);
});

test("should reject cancellation of a COMPLETED appointment", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id, {
    status: "COMPLETED",
  });

  const response = await authenticatedRequest(
    "patch",
    `/api/appointments/${appointment.id}/cancel`,
    token,
  );

  assert.equal(response.status, 409);
});

// --------------------------------------------------
// RESCHEDULE REQUESTS
// --------------------------------------------------

test("should allow a patient to create a reschedule request", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id);

  const response = await authenticatedRequest(
    "post",
    `/api/appointments/${appointment.id}/reschedule-requests`,
    token,
  ).send({
    date: testDate,
    startTime: availableRescheduleTime,
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.status, "success");
  assert.equal(response.body.data.appointmentId, appointment.id);
  assert.equal(response.body.data.status, "PENDING");

  const savedRequest = await prisma.rescheduleRequest.findUnique({
    where: { id: response.body.data.id },
  });

  assert.ok(savedRequest);
  assert.equal(savedRequest.appointmentId, appointment.id);
});

test("should reject a reschedule request with an invalid appointment ID", async () => {
  const { token } = await createFixture();

  const response = await authenticatedRequest(
    "post",
    "/api/appointments/abc/reschedule-requests",
    token,
  ).send({
    date: testDate,
    startTime: availableRescheduleTime,
  });

  assert.equal(response.status, 400);
});

test("should reject a reschedule request with an invalid date", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id);

  const response = await authenticatedRequest(
    "post",
    `/api/appointments/${appointment.id}/reschedule-requests`,
    token,
  ).send({
    date: "2027-02-30",
    startTime: availableRescheduleTime,
  });

  assert.equal(response.status, 400);
});

test("should reject a reschedule request with an invalid start time", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id);

  const response = await authenticatedRequest(
    "post",
    `/api/appointments/${appointment.id}/reschedule-requests`,
    token,
  ).send({
    date: testDate,
    startTime: "25:00",
  });

  assert.equal(response.status, 400);
});

test("should return 404 when rescheduling another patient's appointment", async () => {
  const firstFixture = await createFixture();
  const secondFixture = await createFixture();

  const appointment = await createTestAppointment(
    firstFixture.patient.id,
    firstFixture.doctor.id,
  );

  const response = await authenticatedRequest(
    "post",
    `/api/appointments/${appointment.id}/reschedule-requests`,
    secondFixture.token,
  ).send({
    date: testDate,
    startTime: availableRescheduleTime,
  });

  assert.equal(response.status, 404);
});

test("should reject rescheduling to the same appointment time", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id);

  const response = await authenticatedRequest(
    "post",
    `/api/appointments/${appointment.id}/reschedule-requests`,
    token,
  ).send({
    date: testDate,
    startTime: appointmentStart,
  });

  assert.equal(response.status, 400);
});

test("should reject rescheduling to an unavailable slot", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id);

  const response = await authenticatedRequest(
    "post",
    `/api/appointments/${appointment.id}/reschedule-requests`,
    token,
  ).send({
    date: testDate,
    startTime: "12:00",
  });

  assert.equal(response.status, 409);
});

test("should reject a second pending reschedule request", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id);

  await createTestRescheduleRequest(appointment.id);

  const response = await authenticatedRequest(
    "post",
    `/api/appointments/${appointment.id}/reschedule-requests`,
    token,
  ).send({
    date: testDate,
    startTime: availableRescheduleTime,
  });

  assert.equal(response.status, 409);
});

test("should allow a new reschedule request after the previous one was declined", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id);

  await prisma.rescheduleRequest.create({
    data: {
      appointmentId: appointment.id,
      requestedStartTime: localDateTimeToUtc(testDate, availableRescheduleTime),
      requestedEndTime: localDateTimeToUtc(testDate, "10:40"),
      status: "DECLINED",
    },
  });

  const response = await authenticatedRequest(
    "post",
    `/api/appointments/${appointment.id}/reschedule-requests`,
    token,
  ).send({
    date: testDate,
    startTime: availableRescheduleTime,
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.status, "PENDING");
});

test("should reject rescheduling a COMPLETED appointment", async () => {
  const { patient, doctor, token } = await createFixture();

  const appointment = await createTestAppointment(patient.id, doctor.id, {
    status: "COMPLETED",
  });

  const response = await authenticatedRequest(
    "post",
    `/api/appointments/${appointment.id}/reschedule-requests`,
    token,
  ).send({
    date: testDate,
    startTime: availableRescheduleTime,
  });

  assert.equal(response.status, 409);
});
