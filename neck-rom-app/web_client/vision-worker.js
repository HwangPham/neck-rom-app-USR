import { FaceLandmarker, FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import { measurementFromLandmarks } from "./core.js";

let face;
let pose;
let delegate;
let lastTimestamp = -1;

async function createLandmarkers(delegate) {
  const files = await FilesetResolver.forVisionTasks("/static/dist/wasm");
  const faceTask = await FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: "/models/face_landmarker.task", delegate },
    runningMode: "VIDEO",
    numFaces: 1,
    minFaceDetectionConfidence: 0.3,
    minFacePresenceConfidence: 0.3,
    minTrackingConfidence: 0.3,
  });
  try {
    const poseTask = await PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/models/pose_landmarker_lite.task", delegate },
      runningMode: "VIDEO",
      numPoses: 1,
    });
    return [faceTask, poseTask];
  } catch (error) {
    faceTask.close();
    throw error;
  }
}

self.onmessage = async ({ data }) => {
  if (data.type === "init") {
    try {
      try {
        [face, pose] = await createLandmarkers("GPU");
        delegate = "GPU";
      } catch {
        [face, pose] = await createLandmarkers("CPU");
        delegate = "CPU";
      }
      self.postMessage({ type: "ready", delegate });
    } catch (error) {
      self.postMessage({ type: "error", message: error.message || "Could not load the vision models." });
    }
    return;
  }
  if (data.type !== "frame" || !face || !pose) {
    data.bitmap?.close();
    return;
  }

  try {
    const timestamp = Math.max(data.timestamp, lastTimestamp + 1);
    lastTimestamp = timestamp;
    let faceResult, poseResult;
    try {
      faceResult = face.detectForVideo(data.bitmap, timestamp);
      poseResult = pose.detectForVideo(data.bitmap, timestamp);
    } catch (error) {
      if (delegate !== "GPU") throw error;
      face.close();
      pose.close();
      [face, pose] = await createLandmarkers("CPU");
      delegate = "CPU";
      self.postMessage({ type: "delegate", delegate });
      faceResult = face.detectForVideo(data.bitmap, timestamp);
      poseResult = pose.detectForVideo(data.bitmap, timestamp);
    }
    const measurement = measurementFromLandmarks(faceResult.faceLandmarks, poseResult,
      data.bitmap.width, data.bitmap.height);
    self.postMessage({ type: "measurement", measurement, timestamp });
  } catch (error) {
    self.postMessage({ type: "error", message: error.message || "Vision processing failed." });
  } finally {
    data.bitmap.close();
  }
};
