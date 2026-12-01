const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { promisify } = require("node:util");

const scrypt = promisify(crypto.scrypt);
const root = __dirname;
if (typeof process.loadEnvFile !== "function") {
  throw new Error("Node.js 20.6 or newer is required to load the .env configuration file.");
}
try {
  process.loadEnvFile(path.join(root, ".env"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const notifications = require("./notifications.cjs");
const dataDirectory = path.resolve(process.env.DATA_DIR || path.join(root, "data"));
const usersFile = path.join(dataDirectory, "users.json");
const bookingsFile = path.join(dataDirectory, "bookings.json");
const portfolioDirectory = path.join(dataDirectory, "portfolio");
const maxPortfolioUploadBytes = 20 * 1024 * 1024;
const verificationCodeLifetimeMs = 10 * 60 * 1000;
const verificationResendIntervalMs = 60 * 1000;
const maxVerificationAttempts = 5;
const portfolioFileTypes = {
  "image/jpeg": { extension: ".jpg", kind: "image" },
  "image/png": { extension: ".png", kind: "image" },
  "image/webp": { extension: ".webp", kind: "image" },
  "video/mp4": { extension: ".mp4", kind: "video" },
  "video/webm": { extension: ".webm", kind: "video" },
};
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};
const publicExtensions = new Set(Object.keys(mimeTypes));
let userUpdateQueue = Promise.resolve();
let bookingUpdateQueue = Promise.resolve();
const sessions = new Map();

async function readUsers() {
  try {
    return JSON.parse(await fs.readFile(usersFile, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function readBookings() {
  try {
    return JSON.parse(await fs.readFile(bookingsFile, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function updateUsers(update) {
  const operation = userUpdateQueue.then(async () => {
    const users = await readUsers();
    const result = await update(users);
    await fs.mkdir(dataDirectory, { recursive: true });
    await fs.writeFile(usersFile, JSON.stringify(users, null, 2), "utf8");
    return result;
  });
  userUpdateQueue = operation.catch(() => {});
  return operation;
}

function updateBookings(update) {
  const operation = bookingUpdateQueue.then(async () => {
    const bookings = await readBookings();
    const result = await update(bookings);
    await fs.mkdir(dataDirectory, { recursive: true });
    await fs.writeFile(bookingsFile, JSON.stringify(bookings, null, 2), "utf8");
    return result;
  });
  bookingUpdateQueue = operation.catch(() => {});
  return operation;
}

function sendJson(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function createSession(user) {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, user.id);
  return token;
}

function hashVerificationCode(code, salt) {
  return crypto.createHash("sha256").update(`${salt}:${code}`).digest("hex");
}

function createVerificationChallenge() {
  const emailCode = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const emailSalt = crypto.randomBytes(16).toString("hex");
  const sentAt = new Date().toISOString();
  return {
    emailCode,
    emailVerificationSalt: emailSalt,
    emailVerificationHash: hashVerificationCode(emailCode, emailSalt),
    verificationExpiresAt: new Date(Date.now() + verificationCodeLifetimeMs).toISOString(),
    verificationSentAt: sentAt,
    lastVerificationSentAt: sentAt,
    verificationAttempts: 0,
  };
}

function emailVerificationWaitSeconds(users, email) {
  const lastSentAt = users.reduce((latest, user) => {
    if (user.email !== email) return latest;
    const sentAt = Date.parse(user.lastVerificationSentAt || user.verificationSentAt);
    return Number.isFinite(sentAt) ? Math.max(latest, sentAt) : latest;
  }, 0);
  return Math.max(0, Math.ceil(
    (verificationResendIntervalMs - (Date.now() - lastSentAt)) / 1000
  ));
}

function verificationCodeMatches(code, salt, savedHash) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code) || !salt || !savedHash) return false;
  const expected = Buffer.from(savedHash, "hex");
  const actual = Buffer.from(hashVerificationCode(code, salt), "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function hasDeliveryFailures(deliveries) {
  return Object.values(deliveries).some((delivery) => {
    if (typeof delivery === "string") return delivery !== "sent";
    return hasDeliveryFailures(delivery);
  });
}

function bookingDateLabel(booking) {
  return booking.requestedDate || "no preferred date set";
}

function bookingMessageFor(booking, event, recipient) {
  const service = booking.requestedService || booking.skill || "your service request";
  const date = bookingDateLabel(booking);
  if (event === "created" && recipient === "customer") {
    return `Your request for ${service} on ${date} was sent to ${booking.fundiName}.`;
  }
  if (event === "created") {
    return `You have a new request from ${booking.customerName} for ${service} on ${date}.`;
  }
  const action = {
    accepted: "was accepted",
    declined: "was declined",
    cancelled: "was cancelled",
    completed: "was marked complete",
  }[event];
  return `The booking for ${service} on ${date} ${action}. Customer: ${booking.customerName}. Fundi: ${booking.fundiName}.`;
}

async function notifyBookingParticipants(booking, event) {
  const users = await readUsers();
  const customer = users.find((user) => user.id === booking.customerId);
  const fundi = users.find((user) => user.id === booking.fundiId);
  const recipients = [
    { role: "customer", user: customer },
    { role: "fundi", user: fundi },
  ];
  const deliveries = await Promise.all(recipients.map(async ({ role, user }) => {
    if (!user) {
      console.error(`Could not notify ${role} for booking ${booking.id}: account not found.`);
      return [role, { email: "failed", sms: "failed" }];
    }
    const result = await notifications.sendUserNotification(
      user,
      `Fixiconics booking ${event}`,
      bookingMessageFor(booking, event, role)
    );
    return [role, result];
  }));
  return Object.fromEntries(deliveries);
}

async function getSessionUser(request) {
  const authorization = request.headers.authorization;
  if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) return null;
  const token = authorization.slice("Bearer ".length);
  const userId = sessions.get(token);
  if (!userId) return null;
  const user = (await readUsers()).find((candidate) => candidate.id === userId);
  if (!user) sessions.delete(token);
  return user || null;
}

async function handleListFundis(url, response) {
  const skillQuery = (url.searchParams.get("skill") || "").trim().toLowerCase();
  const users = await readUsers();
  const fundis = users
    .filter((user) => user.accountType === "fundi")
    .filter((user) => !skillQuery || (user.skill || "").toLowerCase().includes(skillQuery))
    .map((user) => ({
      id: user.id,
      fullName: user.fullName,
      skill: user.skill,
    }));
  return sendJson(response, 200, { fundis });
}

function portfolioMediaIsValid(contentType, content) {
  if (contentType === "image/jpeg") {
    return content.length >= 3 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff;
  }
  if (contentType === "image/png") {
    return content.length >= 8 && content.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  }
  if (contentType === "image/webp") {
    return content.length >= 12 &&
      content.toString("ascii", 0, 4) === "RIFF" &&
      content.toString("ascii", 8, 12) === "WEBP";
  }
  if (contentType === "video/mp4") {
    return content.length >= 12 && content.toString("ascii", 4, 8) === "ftyp";
  }
  if (contentType === "video/webm") {
    return content.length >= 4 && content.subarray(0, 4).equals(Buffer.from("1a45dfa3", "hex"));
  }
  return false;
}

async function readBinaryBody(request, maximumSize) {
  const declaredSize = Number(request.headers["content-length"]);
  if (Number.isFinite(declaredSize) && declaredSize > maximumSize) {
    const error = new Error("Media files must be 20 MB or smaller.");
    error.status = 413;
    throw error;
  }

  const chunks = [];
  let totalSize = 0;
  let tooLarge = false;
  for await (const chunk of request) {
    totalSize += chunk.length;
    if (totalSize > maximumSize) {
      tooLarge = true;
    } else {
      chunks.push(chunk);
    }
  }
  if (tooLarge) {
    const error = new Error("Media files must be 20 MB or smaller.");
    error.status = 413;
    throw error;
  }
  if (totalSize === 0) {
    const error = new Error("Choose a non-empty image or video file.");
    error.status = 400;
    throw error;
  }
  return Buffer.concat(chunks, totalSize);
}

function publicPortfolioMedia(media) {
  return {
    id: media.id,
    fileName: media.fileName,
    kind: media.kind,
    contentType: media.contentType,
    createdAt: media.createdAt,
  };
}

async function handleListOwnPortfolio(request, response) {
  const user = await getSessionUser(request);
  if (!user) return sendJson(response, 401, { error: "Please log in to manage your portfolio." });
  if (user.accountType !== "fundi") {
    return sendJson(response, 403, { error: "Only fundi accounts can manage a work portfolio." });
  }
  const fundi = (await readUsers()).find((candidate) => candidate.id === user.id);
  const media = Array.isArray(fundi.portfolioMedia) ? fundi.portfolioMedia : [];
  return sendJson(response, 200, { media: media.map(publicPortfolioMedia) });
}

async function handleListSelectedFundiPortfolio(request, response, fundiId) {
  const customer = await getSessionUser(request);
  if (!customer) return sendJson(response, 401, { error: "Sign in as a customer to view a fundi's portfolio." });
  if (customer.accountType !== "customer") {
    return sendJson(response, 403, { error: "Only customer accounts can view fundi portfolios." });
  }
  const fundi = (await readUsers()).find((candidate) =>
    candidate.id === fundiId && candidate.accountType === "fundi"
  );
  if (!fundi) return sendJson(response, 404, { error: "Fundi profile not found." });
  const media = Array.isArray(fundi.portfolioMedia) ? fundi.portfolioMedia : [];
  return sendJson(response, 200, { media: media.map(publicPortfolioMedia) });
}

async function handleListGalleryPhotos(response) {
  const users = await readUsers();
  const photos = users.flatMap((fundi) => {
    if (fundi.accountType !== "fundi" || !Array.isArray(fundi.portfolioMedia)) return [];
    return fundi.portfolioMedia
      .filter((media) =>
        media.kind === "image" &&
        portfolioFileTypes[media.contentType] &&
        portfolioFileTypes[media.contentType].kind === "image" &&
        /^[0-9a-f-]{36}$/i.test(fundi.id) &&
        /^[0-9a-f-]{36}$/i.test(media.id)
      )
      .map((media) => ({
        id: media.id,
        fundiId: fundi.id,
        fundiName: fundi.fullName,
        skill: fundi.skill || "",
        createdAt: media.createdAt,
        url: `/api/gallery/${encodeURIComponent(fundi.id)}/${encodeURIComponent(media.id)}`,
      }));
  });
  return sendJson(response, 200, { photos });
}

async function handleReadGalleryPhoto(response, fundiId, mediaId) {
  if (!/^[0-9a-f-]{36}$/i.test(fundiId) || !/^[0-9a-f-]{36}$/i.test(mediaId)) {
    return sendJson(response, 404, { error: "Gallery photo not found." });
  }
  const fundi = (await readUsers()).find((candidate) =>
    candidate.id === fundiId && candidate.accountType === "fundi"
  );
  const media = fundi && Array.isArray(fundi.portfolioMedia)
    ? fundi.portfolioMedia.find((item) => item.id === mediaId && item.kind === "image")
    : null;
  const fileType = media && portfolioFileTypes[media.contentType];
  if (!media || !fileType || fileType.kind !== "image") {
    return sendJson(response, 404, { error: "Gallery photo not found." });
  }

  const content = await fs.readFile(path.join(portfolioDirectory, `${media.id}${fileType.extension}`));
  response.writeHead(200, {
    "Content-Type": media.contentType,
    "Content-Length": content.length,
    "Cache-Control": "public, max-age=60",
    "X-Content-Type-Options": "nosniff",
  });
  return response.end(content);
}

async function handleReadSelectedFundiMedia(request, response, fundiId, mediaId) {
  const customer = await getSessionUser(request);
  if (!customer) return sendJson(response, 401, { error: "Sign in as a customer to view this portfolio media." });
  if (customer.accountType !== "customer") {
    return sendJson(response, 403, { error: "Only customer accounts can view fundi portfolio media." });
  }

  const fundi = (await readUsers()).find((candidate) =>
    candidate.id === fundiId && candidate.accountType === "fundi"
  );
  const media = fundi && Array.isArray(fundi.portfolioMedia)
    ? fundi.portfolioMedia.find((item) => item.id === mediaId)
    : null;
  const fileType = media && portfolioFileTypes[media.contentType];
  if (!media || !fileType || !/^[0-9a-f-]{36}$/i.test(media.id)) {
    return sendJson(response, 404, { error: "Portfolio media not found." });
  }

  const filePath = path.join(portfolioDirectory, `${media.id}${fileType.extension}`);
  const content = await fs.readFile(filePath);
  response.writeHead(200, {
    "Content-Type": media.contentType,
    "Content-Length": content.length,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  return response.end(content);
}

async function handleReadOwnPortfolioMedia(request, response, mediaId) {
  const fundi = await getSessionUser(request);
  if (!fundi) return sendJson(response, 401, { error: "Please log in to manage your portfolio." });
  if (fundi.accountType !== "fundi") {
    return sendJson(response, 403, { error: "Only fundi accounts can manage a work portfolio." });
  }
  const savedFundi = (await readUsers()).find((candidate) => candidate.id === fundi.id);
  const media = savedFundi && Array.isArray(savedFundi.portfolioMedia)
    ? savedFundi.portfolioMedia.find((item) => item.id === mediaId)
    : null;
  const fileType = media && portfolioFileTypes[media.contentType];
  if (!media || !fileType || !/^[0-9a-f-]{36}$/i.test(media.id)) {
    return sendJson(response, 404, { error: "Portfolio media not found." });
  }

  const filePath = path.join(portfolioDirectory, `${media.id}${fileType.extension}`);
  const content = await fs.readFile(filePath);
  response.writeHead(200, {
    "Content-Type": media.contentType,
    "Content-Length": content.length,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  return response.end(content);
}

async function handleUploadPortfolioMedia(request, response) {
  const fundi = await getSessionUser(request);
  if (!fundi) return sendJson(response, 401, { error: "Please log in to upload portfolio media." });
  if (fundi.accountType !== "fundi") {
    return sendJson(response, 403, { error: "Only fundi accounts can upload work portfolio media." });
  }

  const contentType = (request.headers["content-type"] || "").toLowerCase().trim();
  const fileType = portfolioFileTypes[contentType];
  if (!fileType) {
    return sendJson(response, 415, { error: "Use a JPEG, PNG or WebP image, or an MP4 or WebM video." });
  }
  const content = await readBinaryBody(request, maxPortfolioUploadBytes);
  if (!portfolioMediaIsValid(contentType, content)) {
    return sendJson(response, 400, { error: "The file content does not match its image or video type." });
  }

  let fileName = request.headers["x-file-name"] || "work-sample";
  try {
    fileName = decodeURIComponent(fileName);
  } catch {
    return sendJson(response, 400, { error: "The file name is invalid." });
  }
  fileName = path.basename(fileName.replace(/[\\/]/g, "/"))
    .replace(/[^a-zA-Z0-9._ -]/g, "_")
    .slice(0, 100) || "work-sample";

  const media = {
    id: crypto.randomUUID(),
    fileName,
    kind: fileType.kind,
    contentType,
    size: content.length,
    createdAt: new Date().toISOString(),
  };
  await fs.mkdir(portfolioDirectory, { recursive: true });
  const filePath = path.join(portfolioDirectory, `${media.id}${fileType.extension}`);
  await fs.writeFile(filePath, content, { flag: "wx" });

  try {
    let uploadError = "";
    const savedMedia = await updateUsers((users) => {
      const savedFundi = users.find((candidate) =>
        candidate.id === fundi.id && candidate.accountType === "fundi"
      );
      if (!savedFundi) return null;
      if (!Array.isArray(savedFundi.portfolioMedia)) savedFundi.portfolioMedia = [];
      if (savedFundi.portfolioMedia.length >= 12) {
        uploadError = "Your portfolio can contain up to 12 photos and videos.";
        return null;
      }
      savedFundi.portfolioMedia.push(media);
      return media;
    });
    if (!savedMedia) {
      await fs.rm(filePath, { force: true });
      if (uploadError) return sendJson(response, 409, { error: uploadError });
      return sendJson(response, 404, { error: "Fundi account not found." });
    }
  } catch (error) {
    await fs.rm(filePath, { force: true });
    throw error;
  }

  return sendJson(response, 201, { media: publicPortfolioMedia(media) });
}

async function handleDeletePortfolioMedia(request, response, mediaId) {
  const fundi = await getSessionUser(request);
  if (!fundi) return sendJson(response, 401, { error: "Please log in to manage your portfolio." });
  if (fundi.accountType !== "fundi") {
    return sendJson(response, 403, { error: "Only fundi accounts can manage a work portfolio." });
  }

  let removedMedia;
  await updateUsers((users) => {
    const savedFundi = users.find((candidate) => candidate.id === fundi.id);
    if (!savedFundi || !Array.isArray(savedFundi.portfolioMedia)) return;
    const index = savedFundi.portfolioMedia.findIndex((item) => item.id === mediaId);
    if (index >= 0) {
      removedMedia = savedFundi.portfolioMedia.splice(index, 1)[0];
    }
  });
  const fileType = removedMedia && portfolioFileTypes[removedMedia.contentType];
  if (!removedMedia || !fileType || !/^[0-9a-f-]{36}$/i.test(removedMedia.id)) {
    return sendJson(response, 404, { error: "Portfolio media not found." });
  }
  const filePath = path.join(portfolioDirectory, `${removedMedia.id}${fileType.extension}`);
  try {
    await fs.rm(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return sendJson(response, 200, { removed: true });
}

async function handleCreateBooking(request, response) {
  const customer = await getSessionUser(request);
  if (!customer) return sendJson(response, 401, { error: "Please log in to request a booking." });
  if (customer.accountType !== "customer") {
    return sendJson(response, 403, { error: "Only customer accounts can request bookings." });
  }

  const body = await readJsonBody(request);
  const fundiId = typeof body.fundiId === "string" ? body.fundiId : "";
  const requestedService = typeof body.requestedService === "string"
    ? body.requestedService.trim()
    : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const requestedDate = typeof body.requestedDate === "string" ? body.requestedDate : "";
  if (!fundiId || !description) {
    return sendJson(response, 400, { error: "Choose a fundi and describe the service you need." });
  }
  if (requestedService.length > 2000) {
    return sendJson(response, 400, { error: "The requested service must be 2000 characters or fewer." });
  }
  if (description.length > 2000) {
    return sendJson(response, 400, { error: "The service description must be 2000 characters or fewer." });
  }
  if (requestedDate) {
    const parsedDate = new Date(`${requestedDate}T00:00:00.000Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ||
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== requestedDate
    ) {
      return sendJson(response, 400, { error: "Enter a valid requested date." });
    }
    if (requestedDate < new Date().toISOString().slice(0, 10)) {
      return sendJson(response, 400, { error: "Choose today or a future date." });
    }
  }

  const users = await readUsers();
  const fundi = users.find((user) => user.id === fundiId && user.accountType === "fundi");
  if (!fundi) {
    return sendJson(response, 404, { error: "The selected fundi account could not be found." });
  }

  const booking = {
    id: crypto.randomUUID(),
    customerId: customer.id,
    customerName: customer.fullName,
    fundiId: fundi.id,
    fundiName: fundi.fullName,
    skill: fundi.skill,
    requestedService: requestedService || description,
    description,
    requestedDate,
    status: "pending",
    createdAt: new Date().toISOString(),
  };
  await updateBookings((bookings) => bookings.push(booking));
  const deliveries = await notifyBookingParticipants(booking, "created");
  return sendJson(response, 201, {
    booking,
    notifications: deliveries,
    notificationWarning: hasDeliveryFailures(deliveries)
      ? "The booking was saved, but some email or SMS notifications could not be sent."
      : "",
  });
}

async function handleListBookings(request, response) {
  const user = await getSessionUser(request);
  if (!user) return sendJson(response, 401, { error: "Please log in to view your bookings." });

  const bookings = await readBookings();
  const userBookings = bookings
    .filter((booking) => user.accountType === "fundi"
      ? booking.fundiId === user.id
      : booking.customerId === user.id)
    .sort((first, second) => second.createdAt.localeCompare(first.createdAt));
  return sendJson(response, 200, { bookings: userBookings });
}

async function handleRespondToBooking(request, response, bookingId) {
  const fundi = await getSessionUser(request);
  if (!fundi) return sendJson(response, 401, { error: "Please log in to respond to booking requests." });
  if (fundi.accountType !== "fundi") {
    return sendJson(response, 403, { error: "Only fundi accounts can respond to booking requests." });
  }

  const body = await readJsonBody(request);
  const status = body.status;
  if (!["accepted", "declined"].includes(status)) {
    return sendJson(response, 400, { error: "Choose whether to accept or decline this request." });
  }

  const result = await updateBookings((bookings) => {
    const booking = bookings.find((candidate) => candidate.id === bookingId);
    if (!booking) return { status: 404, error: "Booking request not found." };
    if (booking.fundiId !== fundi.id) {
      return { status: 403, error: "You cannot respond to another fundi's booking request." };
    }
    if (booking.status !== "pending") {
      return { status: 409, error: "This booking request has already been answered." };
    }
    booking.status = status;
    booking.respondedAt = new Date().toISOString();
    return { status: 200, booking };
  });

  if (result.error) return sendJson(response, result.status, { error: result.error });
  const deliveries = await notifyBookingParticipants(result.booking, status);
  return sendJson(response, result.status, {
    booking: result.booking,
    notifications: deliveries,
    notificationWarning: hasDeliveryFailures(deliveries)
      ? "The booking was updated, but some email or SMS notifications could not be sent."
      : "",
  });
}

async function handleCancelBooking(request, response, bookingId) {
  const customer = await getSessionUser(request);
  if (!customer) return sendJson(response, 401, { error: "Please log in to cancel bookings." });
  if (customer.accountType !== "customer") {
    return sendJson(response, 403, { error: "Only customer accounts can cancel bookings." });
  }

  const result = await updateBookings((bookings) => {
    const booking = bookings.find((candidate) => candidate.id === bookingId);
    if (!booking) return { status: 404, error: "Booking not found." };
    if (booking.customerId !== customer.id) {
      return { status: 403, error: "You cannot cancel another customer's booking." };
    }
    if (!["pending", "accepted"].includes(booking.status)) {
      return { status: 409, error: "This booking can no longer be cancelled." };
    }
    booking.status = "cancelled";
    booking.cancelledAt = new Date().toISOString();
    return { status: 200, booking };
  });

  if (result.error) return sendJson(response, result.status, { error: result.error });
  const deliveries = await notifyBookingParticipants(result.booking, "cancelled");
  return sendJson(response, result.status, {
    booking: result.booking,
    notifications: deliveries,
    notificationWarning: hasDeliveryFailures(deliveries)
      ? "The booking was cancelled, but some email or SMS notifications could not be sent."
      : "",
  });
}

async function handleCompleteBooking(request, response, bookingId) {
  const fundi = await getSessionUser(request);
  if (!fundi) return sendJson(response, 401, { error: "Please log in to update jobs." });
  if (fundi.accountType !== "fundi") {
    return sendJson(response, 403, { error: "Only fundi accounts can mark jobs complete." });
  }

  const result = await updateBookings((bookings) => {
    const booking = bookings.find((candidate) => candidate.id === bookingId);
    if (!booking) return { status: 404, error: "Booking not found." };
    if (booking.fundiId !== fundi.id) {
      return { status: 403, error: "You cannot complete another fundi's booking." };
    }
    if (booking.status !== "accepted") {
      return { status: 409, error: "Only accepted jobs can be marked complete." };
    }
    booking.status = "completed";
    booking.completedAt = new Date().toISOString();
    return { status: 200, booking };
  });

  if (result.error) return sendJson(response, result.status, { error: result.error });
  const deliveries = await notifyBookingParticipants(result.booking, "completed");
  return sendJson(response, result.status, {
    booking: result.booking,
    notifications: deliveries,
    notificationWarning: hasDeliveryFailures(deliveries)
      ? "The job was marked complete, but some email or SMS notifications could not be sent."
      : "",
  });
}

async function readJsonBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 10_000) {
      const error = new Error("Request body is too large.");
      error.status = 413;
      throw error;
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    const error = new Error("Request must contain valid JSON.");
    error.status = 400;
    throw error;
  }
}

function publicUser(user) {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    accountType: user.accountType,
    skill: user.skill,
  };
}

async function handleRegister(request, response) {
  const body = await readJsonBody(request);
  const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phoneInput = typeof body.phone === "string" ? body.phone.trim() : "";
  const phone = notifications.normalizeKenyanPhone(phoneInput);
  const accountType = body.accountType;
  const skill = typeof body.skill === "string" ? body.skill.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!fullName || !email || !phoneInput || !["customer", "fundi"].includes(accountType)) {
    return sendJson(response, 400, { error: "Please complete all required fields." });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return sendJson(response, 400, { error: "Enter a valid email address." });
  }
  if (!phone) {
    return sendJson(response, 400, { error: "Enter a valid Kenyan mobile number, such as 0712 345 678." });
  }
  if (password.length < 8) {
    return sendJson(response, 400, { error: "Password must be at least 8 characters." });
  }
  if (accountType === "fundi" && !skill) {
    return sendJson(response, 400, { error: "Choose your main skill." });
  }

  notifications.assertVerificationReady();
  const salt = crypto.randomBytes(16).toString("hex");
  const passwordHash = (await scrypt(password, salt, 64)).toString("hex");
  const challenge = createVerificationChallenge();
  const { emailCode, ...savedChallenge } = challenge;
  const user = {
    id: crypto.randomUUID(),
    fullName,
    email,
    phone,
    accountType,
    skill: accountType === "fundi" ? skill : "",
    salt,
    passwordHash,
    isVerified: false,
    ...savedChallenge,
  };
  const createdUser = await updateUsers((users) => {
    if (users.some((existingUser) => existingUser.email === email)) {
      return { kind: "duplicate" };
    }
    users.push(user);
    return { kind: "created", user };
  });

  if (createdUser.kind === "duplicate") {
    return sendJson(response, 409, { error: "An account with that email already exists." });
  }
  const createdAccount = createdUser.user;
  const delivery = await notifications.sendVerificationCode(createdAccount, emailCode);
  return sendJson(response, 202, {
    user: publicUser(createdAccount),
    verificationRequired: true,
    delivery,
    deliveryWarning: hasDeliveryFailures(delivery)
      ? "Your account was created, but the verification email could not be sent. Check the email setup or request a new code."
      : "",
  });
}

async function handleVerifyAccount(request, response) {
  const body = await readJsonBody(request);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const emailCode = typeof body.emailCode === "string" ? body.emailCode.trim() : "";
  if (!email || !emailCode) {
    return sendJson(response, 400, { error: "Enter your email address and email verification code." });
  }

  const outcome = await updateUsers((users) => {
    const user = users.find((candidate) =>
      candidate.email === email && candidate.isVerified === false
    );
    if (!user) return { kind: "invalid" };

    const expiresAt = Date.parse(user.verificationExpiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return { kind: "expired" };
    if (user.verificationAttempts >= maxVerificationAttempts) return { kind: "locked" };

    user.verificationAttempts += 1;
    const emailMatches = verificationCodeMatches(
      emailCode,
      user.emailVerificationSalt,
      user.emailVerificationHash
    );
    if (!emailMatches) {
      return {
        kind: user.verificationAttempts >= maxVerificationAttempts ? "locked" : "invalid",
      };
    }

    user.isVerified = true;
    user.verifiedAt = new Date().toISOString();
    [
      "emailVerificationSalt",
      "emailVerificationHash",
      "phoneVerificationSalt",
      "phoneVerificationHash",
      "verificationExpiresAt",
      "verificationSentAt",
      "lastVerificationSentAt",
      "verificationAttempts",
    ].forEach((key) => delete user[key]);
    return { kind: "verified", user };
  });

  if (outcome.kind === "expired") {
    return sendJson(response, 400, { error: "That code has expired. Request a new verification email." });
  }
  if (outcome.kind === "locked") {
    return sendJson(response, 429, { error: "Too many incorrect attempts. Request a new verification email." });
  }
  if (outcome.kind !== "verified") {
    return sendJson(response, 400, { error: "The email address or verification code is incorrect." });
  }

  const user = outcome.user;
  const [welcome, owner] = await Promise.all([
    notifications.sendUserNotification(
      user,
      "Welcome to Fixiconics",
      "Your email has been verified. Your Fixiconics account is ready to use."
    ),
    notifications.sendOwnerNotification(
      "Fixiconics: new verified account",
      `A new ${user.accountType} account has been verified.\nName: ${user.fullName}\nEmail: ${user.email}\nPhone: ${user.phone}`
    ),
  ]);
  return sendJson(response, 200, {
    user: publicUser(user),
    token: createSession(user),
    notifications: { welcome, owner },
    notificationWarning: hasDeliveryFailures(welcome)
      ? "Your account is verified, but a welcome message could not be sent."
      : "",
  });
}

async function handleResendVerification(request, response) {
  const body = await readJsonBody(request);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email) {
    return sendJson(response, 400, { error: "Enter the email address used to register." });
  }
  notifications.assertVerificationReady();

  const outcome = await updateUsers((users) => {
    const user = users.find((candidate) =>
      candidate.email === email && candidate.isVerified === false
    );
    if (!user) return null;

    const retryAfterSeconds = emailVerificationWaitSeconds(users, email);
    const codeIsActive = Date.parse(user.verificationExpiresAt) > Date.now();
    if (retryAfterSeconds > 0 && codeIsActive) {
      return {
        kind: "cooldown",
        retryAfterSeconds,
      };
    }

    const challenge = createVerificationChallenge();
    const { emailCode, ...savedChallenge } = challenge;
    Object.assign(user, savedChallenge);
    return { kind: "sent", user, emailCode };
  });

  if (!outcome) {
    return sendJson(response, 202, {
      message: "If an unverified account matches that email, a new verification email will be sent.",
    });
  }
  if (outcome.kind === "cooldown") {
    return sendJson(response, 429, {
      error: `Please wait ${outcome.retryAfterSeconds} seconds before requesting another verification email.`,
      retryAfterSeconds: outcome.retryAfterSeconds,
    });
  }
  const delivery = await notifications.sendVerificationCode(outcome.user, outcome.emailCode);
  return sendJson(response, 202, {
    message: "A new verification code has been sent to your email.",
    delivery,
    deliveryWarning: hasDeliveryFailures(delivery)
      ? "The verification email could not be sent. Check the email setup and try again."
      : "",
  });
}

async function handleLogin(request, response) {
  const body = await readJsonBody(request);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) {
    return sendJson(response, 400, { error: "Enter your email and password." });
  }

  const user = (await readUsers()).find((candidate) => candidate.email === email);
  if (!user) return sendJson(response, 401, { error: "Invalid email or password." });

  const attemptedHash = await scrypt(password, user.salt, 64);
  const savedHash = Buffer.from(user.passwordHash, "hex");
  if (
    attemptedHash.length !== savedHash.length ||
    !crypto.timingSafeEqual(attemptedHash, savedHash)
  ) {
    return sendJson(response, 401, { error: "Invalid email or password." });
  }
  if (user.isVerified === false) {
    return sendJson(response, 403, {
      error: "Verify your email with the code sent during registration before logging in.",
    });
  }
  return sendJson(response, 200, {
    user: publicUser(user),
    token: createSession(user),
  });
}

async function serveFile(request, response, pathname) {
  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.resolve(root, `.${requestedPath}`);
  if (!filePath.startsWith(`${root}${path.sep}`)) {
    response.writeHead(403);
    return response.end("Forbidden");
  }

  const extension = path.extname(filePath).toLowerCase();
  if (!publicExtensions.has(extension)) {
    response.writeHead(404);
    return response.end("Not found");
  }

  try {
    const content = await fs.readFile(filePath);
    response.writeHead(200, {
      "Content-Type": mimeTypes[extension],
      "X-Content-Type-Options": "nosniff",
    });
    if (request.method === "HEAD") return response.end();
    return response.end(content);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EISDIR") {
      response.writeHead(404);
      return response.end("Not found");
    }
    throw error;
  }
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "GET" && url.pathname === "/api/health") {
      return sendJson(response, 200, { status: "ok" });
    }
    if (request.method === "GET" && url.pathname === "/api/fundis") {
      return await handleListFundis(url, response);
    }
    if (request.method === "GET" && url.pathname === "/api/gallery") {
      return await handleListGalleryPhotos(response);
    }
    const galleryPhotoMatch = url.pathname.match(/^\/api\/gallery\/([^/]+)\/([^/]+)$/);
    if (request.method === "GET" && galleryPhotoMatch) {
      return await handleReadGalleryPhoto(response, galleryPhotoMatch[1], galleryPhotoMatch[2]);
    }
    if (request.method === "GET" && url.pathname === "/api/fundi/media") {
      return await handleListOwnPortfolio(request, response);
    }
    if (request.method === "POST" && url.pathname === "/api/fundi/media") {
      return await handleUploadPortfolioMedia(request, response);
    }
    const fundiMediaDeleteMatch = url.pathname.match(/^\/api\/fundi\/media\/([^/]+)$/);
    if (request.method === "GET" && fundiMediaDeleteMatch) {
      return await handleReadOwnPortfolioMedia(request, response, fundiMediaDeleteMatch[1]);
    }
    if (request.method === "DELETE" && fundiMediaDeleteMatch) {
      return await handleDeletePortfolioMedia(request, response, fundiMediaDeleteMatch[1]);
    }
    const selectedFundiMediaMatch = url.pathname.match(/^\/api\/fundis\/([^/]+)\/media$/);
    if (request.method === "GET" && selectedFundiMediaMatch) {
      return await handleListSelectedFundiPortfolio(request, response, selectedFundiMediaMatch[1]);
    }
    const selectedFundiFileMatch = url.pathname.match(/^\/api\/fundis\/([^/]+)\/media\/([^/]+)$/);
    if (request.method === "GET" && selectedFundiFileMatch) {
      return await handleReadSelectedFundiMedia(
        request,
        response,
        selectedFundiFileMatch[1],
        selectedFundiFileMatch[2]
      );
    }
    if (request.method === "GET" && url.pathname === "/api/bookings") {
      return await handleListBookings(request, response);
    }
    if (request.method === "POST" && url.pathname === "/api/bookings") {
      return await handleCreateBooking(request, response);
    }
    const bookingResponseMatch = url.pathname.match(/^\/api\/bookings\/([^/]+)\/respond$/);
    if (request.method === "POST" && bookingResponseMatch) {
      return await handleRespondToBooking(request, response, bookingResponseMatch[1]);
    }
    const bookingCancelMatch = url.pathname.match(/^\/api\/bookings\/([^/]+)\/cancel$/);
    if (request.method === "POST" && bookingCancelMatch) {
      return await handleCancelBooking(request, response, bookingCancelMatch[1]);
    }
    const bookingCompleteMatch = url.pathname.match(/^\/api\/bookings\/([^/]+)\/complete$/);
    if (request.method === "POST" && bookingCompleteMatch) {
      return await handleCompleteBooking(request, response, bookingCompleteMatch[1]);
    }
    if (request.method === "POST" && url.pathname === "/api/register") {
      return await handleRegister(request, response);
    }
    if (request.method === "POST" && url.pathname === "/api/verify-account") {
      return await handleVerifyAccount(request, response);
    }
    if (request.method === "POST" && url.pathname === "/api/resend-verification") {
      return await handleResendVerification(request, response);
    }
    if (request.method === "POST" && url.pathname === "/api/login") {
      return await handleLogin(request, response);
    }
    if (["GET", "HEAD"].includes(request.method)) {
      return await serveFile(request, response, decodeURIComponent(url.pathname));
    }
    return sendJson(response, 404, { error: "Route not found." });
  } catch (error) {
    if (error.status) return sendJson(response, error.status, { error: error.message });
    console.error("Request failed:", error);
    return sendJson(response, 500, { error: "An unexpected server error occurred." });
  }
});

const port = Number(process.env.PORT) || 3000;
server.listen(port, "0.0.0.0", () => {
  console.log(`Fixiconics server running at http://localhost:${port}`);
});
