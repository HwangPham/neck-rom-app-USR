import { FaceLandmarker, FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import { measurementFromLandmarks } from "./core.js";

let face;
let pose;
let delegate;
let lastTimestamp = -1;
let faceConfidence = 0.3;

async function createLandmarkers(delegate) {
  const files = await FilesetResolver.forVisionTasks("/static/dist/wasm");
  const faceTask = await FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: "/models/face_landmarker.task", delegate },
    runningMode: "VIDEO",
    numFaces: 1,
    minFaceDetectionConfidence: faceConfidence,
    minFacePresenceConfidence: faceConfidence,
    minTrackingConfidence: faceConfidence,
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
      faceConfidence = data.preferCpu ? 0.2 : 0.3;
      if (data.preferCpu) {
        try {
          [face, pose] = await createLandmarkers("CPU");
          delegate = "CPU";
        } catch {
          [face, pose] = await createLandmarkers("GPU");
          delegate = "GPU";
        }
      } else {
        try {
          [face, pose] = await createLandmarkers("GPU");
          delegate = "GPU";
        } catch {
          [face, pose] = await createLandmarkers("CPU");
          delegate = "CPU";
        }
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
    const image = data.imageData
      ? new ImageData(new Uint8ClampedArray(data.imageData.pixels), data.imageData.width, data.imageData.height)
      : data.bitmap;
    let faceResult, poseResult;
    try {
      faceResult = face.detectForVideo(image, timestamp);
      poseResult = pose.detectForVideo(image, timestamp);
    } catch (error) {
      if (delegate !== "GPU") throw error;
      face.close();
      pose.close();
      [face, pose] = await createLandmarkers("CPU");
      delegate = "CPU";
      self.postMessage({ type: "delegate", delegate });
      faceResult = face.detectForVideo(image, timestamp);
      poseResult = pose.detectForVideo(image, timestamp);
    }
    const measurement = measurementFromLandmarks(faceResult.faceLandmarks, poseResult,
      image.width, image.height);
    self.postMessage({ type: "measurement", measurement, timestamp });
  } catch (error) {
    self.postMessage({ type: "error", message: error.message || "Vision processing failed." });
  } finally {
    data.bitmap?.close();
  }
};
