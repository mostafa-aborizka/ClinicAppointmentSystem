import test, { after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import prisma from "../src/config/prisma.js";
import app from "../src/app.js";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import {
  localDateTimeToUtc,
  utcToLocalDateTime,
} from "../src/utils/timezone.js";

const prefix = "integration-test-workflow-";
const passwordHash = await bcrypt.hash("password123", 12);

const rescheduleDate = "2027-01-02"; // Saturday

async function createUser(role) {
  return prisma.user.create({
    data: {
      name: `Workflow ${role}`,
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
    date = rescheduleDate,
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

async function createRescheduleRequest(appointmentId) {
  return prisma.rescheduleRequest.create({
    data: {
      appointmentId,
      requestedStartTime: localDateTimeToUtc(rescheduleDate, "10:10"),
      requestedEndTime: localDateTimeToUtc(rescheduleDate, "10:40"),
      status: "PENDING",
    },
  });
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
// RESCHEDULE REQUEST REVIEW
// --------------------------------------------------

test("doctor can see their own pending reschedule requests", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);
  const rescheduleRequest = await createRescheduleRequest(appointment.id);

  const response = await auth("get", "/api/reschedule-requests", doctor);

  assert.equal(response.status, 200);
  const requestIds = response.body.data.map(item => item.id);
  assert.ok(requestIds.includes(rescheduleRequest.id));
});

test("doctor cannot see another doctor's reschedule requests", async () => {
  const { patient, doctor } = await createFixture();
  const otherDoctor = await createUser("DOCTOR");

  const appointment = await createAppointment(patient.id, doctor.id);
  const rescheduleRequest = await createRescheduleRequest(appointment.id);

  const response = await auth("get", "/api/reschedule-requests", otherDoctor);

  assert.equal(response.status, 200);
  const requestIds = response.body.data.map(item => item.id);
  assert.ok(!requestIds.includes(rescheduleRequest.id));
});

test("receptionist can see pending reschedule requests", async () => {
  const { patient, doctor, receptionist } = await createFixture();

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "CONFIRMED",
  });

  const rescheduleRequest = await createRescheduleRequest(appointment.id);
  const response = await auth("get", "/api/reschedule-requests", receptionist);
  assert.equal(response.status, 200);
  const requestIds = response.body.data.map(item => item.id);
  assert.ok(requestIds.includes(rescheduleRequest.id));
});

test("doctor can approve their own reschedule request", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);
  const rescheduleRequest = await createRescheduleRequest(appointment.id);

  const response = await auth(
    "patch",
    `/api/reschedule-requests/${rescheduleRequest.id}/approve`,
    doctor,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "APPROVED");
  assert.equal(response.body.data.reviewedById, doctor.id);

  const updatedAppointment = await prisma.appointment.findUnique({
    where: { id: appointment.id },
  });

  assert.equal(
    updatedAppointment.startTime.getTime(),
    localDateTimeToUtc(rescheduleDate, "10:10").getTime(),
  );
});

test("doctor cannot approve another doctor's request", async () => {
  const { patient, doctor } = await createFixture();
  const otherDoctor = await createUser("DOCTOR");

  const appointment = await createAppointment(patient.id, doctor.id);
  const rescheduleRequest = await createRescheduleRequest(appointment.id);

  const response = await auth(
    "patch",
    `/api/reschedule-requests/${rescheduleRequest.id}/approve`,
    otherDoctor,
  );

  assert.equal(response.status, 404);
});

test("cannot approve an already reviewed request", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);
  const rescheduleRequest = await createRescheduleRequest(appointment.id);

  await prisma.rescheduleRequest.update({
    where: { id: rescheduleRequest.id },
    data: { status: "DECLINED" },
  });

  const response = await auth(
    "patch",
    `/api/reschedule-requests/${rescheduleRequest.id}/approve`,
    doctor,
  );

  assert.equal(response.status, 404);
});

test("cannot approve a request when its appointment is completed", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "COMPLETED",
  });
  const rescheduleRequest = await createRescheduleRequest(appointment.id);

  const response = await auth(
    "patch",
    `/api/reschedule-requests/${rescheduleRequest.id}/approve`,
    doctor,
  );

  assert.equal(response.status, 409);
});

test("cannot approve a reschedule when the requested slot is no longer available", async () => {
  const { patient, doctor } = await createFixture();

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "CONFIRMED",
  });

  const rescheduleRequest = await createRescheduleRequest(appointment.id);

  // Another appointment takes the requested slot.
  await createAppointment(patient.id, doctor.id, {
    startTime: "10:10",
    endTime: "10:40",
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/reschedule-requests/${rescheduleRequest.id}/approve`,
    doctor,
  );

  assert.equal(response.status, 409);

  const savedAppointment = await prisma.appointment.findUnique({
    where: { id: appointment.id },
  });

  const savedRequest = await prisma.rescheduleRequest.findUnique({
    where: { id: rescheduleRequest.id },
  });

  assert.equal(
    savedAppointment.startTime.getTime(),
    localDateTimeToUtc(rescheduleDate, "09:00").getTime(),
  );

  assert.equal(savedRequest.status, "PENDING");
});

test("doctor can decline their own reschedule request", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);
  const rescheduleRequest = await createRescheduleRequest(appointment.id);

  const response = await auth(
    "patch",
    `/api/reschedule-requests/${rescheduleRequest.id}/decline`,
    doctor,
  ).send({ declineReason: "Schedule conflict" });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "DECLINED");
  assert.equal(response.body.data.reviewedById, doctor.id);

  const savedRequest = await prisma.rescheduleRequest.findUnique({
    where: { id: rescheduleRequest.id },
  });

  assert.equal(savedRequest.declineReason, "Schedule conflict");
});

test("decline rejects an invalid decline reason", async () => {
  const { patient, doctor } = await createFixture();
  const appointment = await createAppointment(patient.id, doctor.id);
  const rescheduleRequest = await createRescheduleRequest(appointment.id);

  const response = await auth(
    "patch",
    `/api/reschedule-requests/${rescheduleRequest.id}/decline`,
    doctor,
  ).send({ declineReason: 123 });

  assert.equal(response.status, 400);
});

// --------------------------------------------------
// CHECK-IN AND COMPLETION
// --------------------------------------------------

test("doctor can check in their confirmed appointment today", async () => {
  const { patient, doctor } = await createFixture();
  const today = utcToLocalDateTime(new Date()).date;

  const appointment = await createAppointment(patient.id, doctor.id, {
    date: today,
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/check-in`,
    doctor,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "CHECKED_IN");
});

test("receptionist can check in a confirmed appointment today", async () => {
  const { patient, doctor, receptionist } = await createFixture();
  const today = utcToLocalDateTime(new Date()).date;

  const appointment = await createAppointment(patient.id, doctor.id, {
    date: today,
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/check-in`,
    receptionist,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "CHECKED_IN");
});

test("doctor cannot check in another doctor's appointment", async () => {
  const { patient, doctor } = await createFixture();
  const otherDoctor = await createUser("DOCTOR");
  const today = utcToLocalDateTime(new Date()).date;

  const appointment = await createAppointment(patient.id, doctor.id, {
    date: today,
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/check-in`,
    otherDoctor,
  );

  assert.equal(response.status, 404);
});

test("cannot check in an appointment scheduled for another date", async () => {
  const { patient, doctor } = await createFixture();

  const appointment = await createAppointment(patient.id, doctor.id, {
    date: rescheduleDate,
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/check-in`,
    doctor,
  );

  assert.equal(response.status, 409);
});

test("cannot check in an appointment that is not confirmed", async () => {
  const { patient, doctor } = await createFixture();
  const today = utcToLocalDateTime(new Date()).date;

  const appointment = await createAppointment(patient.id, doctor.id, {
    date: today,
    status: "REQUESTED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/check-in`,
    doctor,
  );

  assert.equal(response.status, 409);
});

test("doctor can complete a checked-in appointment", async () => {
  const { patient, doctor } = await createFixture();
  const today = utcToLocalDateTime(new Date()).date;

  const appointment = await createAppointment(patient.id, doctor.id, {
    date: today,
    status: "CHECKED_IN",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/complete`,
    doctor,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, "COMPLETED");
});

test("doctor cannot complete another doctor's appointment", async () => {
  const { patient, doctor } = await createFixture();
  const otherDoctor = await createUser("DOCTOR");
  const today = utcToLocalDateTime(new Date()).date;

  const appointment = await createAppointment(patient.id, doctor.id, {
    date: today,
    status: "CHECKED_IN",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/complete`,
    otherDoctor,
  );

  assert.equal(response.status, 404);
});

test("cannot complete an appointment that is not checked in", async () => {
  const { patient, doctor } = await createFixture();

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "CONFIRMED",
  });

  const response = await auth(
    "patch",
    `/api/appointments/${appointment.id}/complete`,
    doctor,
  );

  assert.equal(response.status, 409);
});

// --------------------------------------------------
// CONSULTATIONS
// --------------------------------------------------

test("doctor can create a consultation for their checked-in appointment", async () => {
  const { patient, doctor } = await createFixture();

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "CHECKED_IN",
  });

  const response = await auth(
    "post",
    `/api/appointments/${appointment.id}/consultation`,
    doctor,
  ).send({
    diagnosis: "Common cold",
    notes: "Patient is recovering well",
    prescription: "Medication A",
    requestedTests: "Blood test",
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.diagnosis, "Common cold");
  assert.equal(response.body.data.appointmentId, appointment.id);
});

test("consultation creation rejects empty diagnosis or notes", async () => {
  const { patient, doctor } = await createFixture();

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "CHECKED_IN",
  });

  const response = await auth(
    "post",
    `/api/appointments/${appointment.id}/consultation`,
    doctor,
  ).send({
    diagnosis: " ",
    notes: "Some notes",
  });

  assert.equal(response.status, 400);
});

test("doctor cannot create a consultation for another doctor's appointment", async () => {
  const { patient, doctor } = await createFixture();
  const otherDoctor = await createUser("DOCTOR");

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "CHECKED_IN",
  });

  const response = await auth(
    "post",
    `/api/appointments/${appointment.id}/consultation`,
    otherDoctor,
  ).send({
    diagnosis: "Diagnosis",
    notes: "Notes",
  });

  assert.equal(response.status, 404);
});

test("cannot create a second consultation for the same appointment", async () => {
  const { patient, doctor } = await createFixture();

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "CHECKED_IN",
  });

  const payload = {
    diagnosis: "Diagnosis",
    notes: "Notes",
  };

  const firstResponse = await auth(
    "post",
    `/api/appointments/${appointment.id}/consultation`,
    doctor,
  ).send(payload);

  assert.equal(firstResponse.status, 201);

  const secondResponse = await auth(
    "post",
    `/api/appointments/${appointment.id}/consultation`,
    doctor,
  ).send(payload);

  assert.equal(secondResponse.status, 409);
});

test("patient can retrieve their own consultation", async () => {
  const { patient, doctor } = await createFixture();

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "COMPLETED",
  });

  await prisma.consultation.create({
    data: {
      appointmentId: appointment.id,
      diagnosis: "Diagnosis",
      notes: "Notes",
    },
  });

  const response = await auth(
    "get",
    `/api/appointments/${appointment.id}/consultation`,
    patient,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.diagnosis, "Diagnosis");
});

test("patient cannot retrieve another patient's consultation", async () => {
  const { patient, doctor } = await createFixture();
  const anotherPatient = await createUser("PATIENT");

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "COMPLETED",
  });

  await prisma.consultation.create({
    data: {
      appointmentId: appointment.id,
      diagnosis: "Diagnosis",
      notes: "Notes",
    },
  });

  const response = await auth(
    "get",
    `/api/appointments/${appointment.id}/consultation`,
    anotherPatient,
  );

  assert.equal(response.status, 404);
});

test("doctor can retrieve their own consultation", async () => {
  const { patient, doctor } = await createFixture();

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "COMPLETED",
  });

  await prisma.consultation.create({
    data: {
      appointmentId: appointment.id,
      diagnosis: "Diagnosis",
      notes: "Notes",
    },
  });

  const response = await auth(
    "get",
    `/api/appointments/${appointment.id}/consultation`,
    doctor,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.appointmentId, appointment.id);
});

test("patient can retrieve their consultation history", async () => {
  const { patient, doctor } = await createFixture();

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "COMPLETED",
  });

  await prisma.consultation.create({
    data: {
      appointmentId: appointment.id,
      diagnosis: "History diagnosis",
      notes: "History notes",
    },
  });

  const response = await auth("get", "/api/patients/me/consultations", patient);

  assert.equal(response.status, 200);
  assert.ok(
    response.body.data.some(item => item.diagnosis === "History diagnosis"),
  );
});

test("receptionist cannot retrieve an individual consultation", async () => {
  const { patient, doctor, receptionist } = await createFixture();

  const appointment = await createAppointment(patient.id, doctor.id, {
    status: "COMPLETED",
  });

  await prisma.consultation.create({
    data: {
      appointmentId: appointment.id,
      diagnosis: "Diagnosis",
      notes: "Notes",
    },
  });

  const response = await auth(
    "get",
    `/api/appointments/${appointment.id}/consultation`,
    receptionist,
  );

  assert.equal(response.status, 403);
});
