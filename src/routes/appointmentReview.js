import express from "express";
import prisma from "../config/prisma.js";
import authorize from "../middleware/authorize.js";

const router = express.Router();

const appointmentFields = {
  id: true,
  patientId: true,
  doctorId: true,
  startTime: true,
  endTime: true,
  status: true,
};

// Builds a handler that moves an appointment from one status to another.
// Doctors can only act on their own appointments; receptionists on any.
function transitionHandler({ from, to, notAllowedMessage, validate }) {
  return async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({
        status: "error",
        message: "Invalid appointment id",
      });
    }
    try {
      const where = {
        id,
        ...(req.user.role === "DOCTOR" ? { doctorId: req.user.id } : {}),
      };
      const appointment = await prisma.appointment.findFirst({
        where,
        select: {
          id: true,
          status: true,
          startTime: true,
          endTime: true,
        },
      });
      if (!appointment) {
        return res.status(404).json({
          status: "error",
          message: "Failed to find appointment",
        });
      }
      if (appointment.status !== from) {
        return res.status(409).json({
          status: "error",
          message: notAllowedMessage,
        });
      }
      const problem = validate?.(appointment);
      if (problem) {
        return res.status(409).json({
          status: "error",
          message: problem,
        });
      }
      // The status in the WHERE clause guards against two people
      // updating the same appointment at the same time.
      const updated = await prisma.appointment.updateMany({
        where: { ...where, status: from },
        data: { status: to },
      });
      if (updated.count === 0) {
        return res.status(409).json({
          status: "error",
          message:
            "Appointment could not be updated. Its status may have changed.",
        });
      }
      const result = await prisma.appointment.findUnique({
        where: { id },
        select: appointmentFields,
      });
      return res.status(200).json({
        status: "success",
        data: result,
      });
    } catch (error) {
      console.error(`Failed to move appointment to ${to}`, error);
      return res.status(500).json({
        status: "error",
        message: "Internal server error",
      });
    }
  };
}

router.patch(
  "/:id/confirm",
  authorize("DOCTOR", "RECEPTIONIST"),
  transitionHandler({
    from: "REQUESTED",
    to: "CONFIRMED",
    notAllowedMessage: "Only requested appointments can be confirmed",
    validate: appointment =>
      appointment.endTime <= new Date()
        ? "Appointment time has already passed"
        : null,
  }),
);

router.patch(
  "/:id/decline",
  authorize("DOCTOR", "RECEPTIONIST"),
  transitionHandler({
    from: "REQUESTED",
    to: "DECLINED",
    notAllowedMessage: "Only requested appointments can be declined",
  }),
);

router.patch(
  "/:id/no-show",
  authorize("DOCTOR", "RECEPTIONIST"),
  transitionHandler({
    from: "CONFIRMED",
    to: "NO_SHOW",
    notAllowedMessage: "Only confirmed appointments can be marked as no-show",
    validate: appointment =>
      appointment.startTime > new Date()
        ? "Appointment has not started yet"
        : null,
  }),
);

export default router;
