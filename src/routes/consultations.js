import express from "express";
import prisma from "../config/prisma.js";
import authorize from "../middleware/authorize.js";

const router = express.Router();

router.post("/:id/consultation", authorize("DOCTOR"), async (req, res) => {
  const id = Number(req.params.id);
  const { diagnosis, notes, prescription, requestedTests } = req.body;
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({
      status: "error",
      message: "Invalid appointment id",
    });
  }
  try {
    const appointment = await prisma.appointment.findFirst({
      where: {
        id,
        doctorId: req.user.id,
      },
      select: {
        id: true,
        status: true,
      },
    });
    if (!appointment) {
      return res.status(404).json({
        status: "error",
        message: "Failed to find appointment",
      });
    }
    const allowedStatuses = ["CHECKED_IN", "COMPLETED"];
    if (!allowedStatuses.includes(appointment.status)) {
      return res.status(409).json({
        status: "error",
        message: "Can not create a consultaion for this appointment",
      });
    }
    if (
      typeof diagnosis !== "string" ||
      diagnosis.trim().length <= 0 ||
      typeof notes !== "string" ||
      notes.trim().length <= 0
    ) {
      return res.status(400).json({
        status: "error",
        message: "Invalid consultation data",
      });
    }
    if (
      (prescription !== undefined && typeof prescription !== "string") ||
      (requestedTests !== undefined && typeof requestedTests !== "string")
    ) {
      return res.status(400).json({
        status: "error",
        message: "Prescription and requestedTests must be strings",
      });
    }
    const consultation = await prisma.consultation.create({
      data: {
        appointmentId: id,
        diagnosis: diagnosis.trim(),
        notes: notes.trim(),
        prescription: prescription?.trim() || null,
        requestedTests: requestedTests?.trim() || null,
      },
    });
    return res.status(201).json({
      status: "success",
      data: consultation,
    });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({
        status: "error",
        message: "A consultation record already exists",
      });
    }
    console.error("Failed to create consultation", error);
    res.status(500).json({
      status: "error",
      message: "Internal server error",
    });
  }
});

router.get(
  "/:id/consultation",
  authorize("DOCTOR", "PATIENT"),
  async (req, res) => {
    const id = Number(req.params.id);
    const role = req.user.role;
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({
        status: "error",
        message: "Invalid appointment id",
      });
    }
    try {
      const where = {
        id,
        ...(role === "DOCTOR"
          ? { doctorId: req.user.id }
          : { patientId: req.user.id }),
      };
      const appointment = await prisma.appointment.findFirst({
        where,
        select: {
          id: true,
          consultation: true,
        },
      });
      if (!appointment) {
        return res.status(404).json({
          status: "error",
          message: "Failed to find appointment",
        });
      }
      if (!appointment.consultation) {
        return res.status(404).json({
          status: "error",
          message: "Consultation was not found",
        });
      }
      return res.status(200).json({
        status: "success",
        data: appointment.consultation,
      });
    } catch (error) {
      console.error("Failed to retrieve consultation", error);
      res.status(500).json({
        status: "error",
        message: "Internal server error",
      });
    }
  },
);

router.get("/me/consultations", async (req, res) => {
  const id = req.user.id;
  try {
    const consultations = await prisma.consultation.findMany({
      where: {
        appointment: {
          patientId: id,
        },
      },
      select: {
        id: true,
        appointment: {
          select: {
            startTime: true,
            doctor: {
              select: {
                name: true,
              },
            },
          },
        },
        diagnosis: true,
        notes: true,
        prescription: true,
        requestedTests: true,
      },
      orderBy: {
        appointment: {
          startTime: "desc",
        },
      },
    });
    return res.status(200).json({
      status: "success",
      data: consultations,
    });
  } catch (error) {
    console.error("Failed to retrieve consultations", error);
    res.status(500).json({
      status: "error",
      message: "Internal server error",
    });
  }
});
export default router;
