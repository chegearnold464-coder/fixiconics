const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

async function getAvailablePort() {
    const portServer = net.createServer();
    await new Promise((resolve, reject) => {
        portServer.once("error", reject);
        portServer.listen(0, "127.0.0.1", resolve);
    });
    const { port } = portServer.address();
    await new Promise((resolve, reject) => {
        portServer.close((error) => error ? reject(error) : resolve());
    });
    return port;
}

async function waitForServer(url, process) {
    for (let attempt = 0; attempt < 50; attempt += 1) {
        if (process.exitCode !== null) {
            throw new Error("Test server exited before becoming ready.");
        }
        try {
            const response = await fetch(url);
            if (response.ok) return;
        } catch {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
    }
    throw new Error("Test server did not start in time.");
}

async function requestJson(url, options) {
    const response = await fetch(url, options);
    return { response, body: await response.json() };
}

async function registerPendingAccount(baseUrl, notificationsFile, account) {
    const { response, body } = await requestJson(`${baseUrl}/api/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(account),
    });
    assert.equal(response.status, 202);
    assert.equal(body.verificationRequired, true);

    const notifications = JSON.parse(await fs.readFile(notificationsFile, "utf8"));
    const challenge = notifications
        .filter((entry) => entry.kind === "verification" && entry.email === account.email.toLowerCase())
        .pop();
    assert.ok(challenge, "registration should send an email verification code");
    assert.equal("phoneCode" in challenge, false);
    return { user: body.user, emailCode: challenge.emailCode };
}

async function verifyAccount(baseUrl, pending, codes = pending) {
    const { response, body } = await requestJson(`${baseUrl}/api/verify-account`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            email: pending.user.email,
            emailCode: codes.emailCode,
        }),
    });
    return { response, body };
}

test("customers can request a booking and fundis can accept it", async (t) => {
    const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "fixiconics-api-test-"));
    const dataDirectory = path.join(temporaryRoot, "persistent-data");
    const port = await getAvailablePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    await fs.mkdir(dataDirectory);
    await fs.writeFile(path.join(dataDirectory, "users.json"), "[]", "utf8");
    await fs.copyFile(path.join(__dirname, "server.js"), path.join(temporaryRoot, "server.js"));
    const notificationsFile = path.join(temporaryRoot, "notifications-test.json");
    await fs.writeFile(path.join(temporaryRoot, "notifications.cjs"), `
const fs = require("node:fs/promises");
const path = require("node:path");
const logFile = path.join(__dirname, "notifications-test.json");

async function record(message) {
  let messages = [];
  try {
    messages = JSON.parse(await fs.readFile(logFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  messages.push(message);
  await fs.writeFile(logFile, JSON.stringify(messages), "utf8");
}

exports.assertVerificationReady = function() {};
exports.normalizeKenyanPhone = function(phone) {
  const compact = phone.replace(/[\\s()-]/g, "");
  if (/^0[17]\\d{8}$/.test(compact)) return "+254" + compact.slice(1);
  if (/^254[17]\\d{8}$/.test(compact)) return "+" + compact;
  if (/^\\+254[17]\\d{8}$/.test(compact)) return compact;
  return "";
};
exports.sendVerificationCode = async function(user, emailCode) {
  await record({kind:"verification", email:user.email, emailCode});
  return {email:"sent"};
};
exports.sendUserNotification = async function(user, subject, message) {
  await record({kind:"user", email:user.email, subject, message});
  return {email:"sent", sms:"sent"};
};
exports.sendOwnerNotification = async function(subject, message) {
  await record({kind:"owner", subject, message});
  return {email:"sent", sms:"sent"};
};
`, "utf8");

    const serverProcess = spawn(process.execPath, [path.join(temporaryRoot, "server.js")], {
        cwd: temporaryRoot,
        env: { ...process.env, PORT: String(port), DATA_DIR: dataDirectory },
        stdio: "ignore",
    });
    t.after(async () => {
        if (serverProcess.exitCode === null) {
            const processClosed = once(serverProcess, "close");
            serverProcess.kill();
            await processClosed;
        }
        await fs.rm(temporaryRoot, { recursive: true, force: true });
    });
    await waitForServer(`${baseUrl}/api/health`, serverProcess);

    const customerPending = await registerPendingAccount(baseUrl, notificationsFile, {
            fullName: "Test Customer",
            email: "customer@example.test",
            phone: "0700000000",
            accountType: "customer",
            password: "customer-password",
    });
    const pendingUsers = JSON.parse(await fs.readFile(path.join(dataDirectory, "users.json"), "utf8"));
    assert.equal(pendingUsers[0].isVerified, false);
    assert.equal("emailCode" in pendingUsers[0], false);
    assert.equal("phoneCode" in pendingUsers[0], false);
    assert.equal("phoneVerificationHash" in pendingUsers[0], false);
    const { response: samePhoneRegistrationResponse } = await requestJson(`${baseUrl}/api/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            fullName: "Another Customer",
            email: "another-customer@example.test",
            phone: "0700000000",
            accountType: "customer",
            password: "another-password",
        }),
    });
    assert.equal(samePhoneRegistrationResponse.status, 202);
    const { response: resendResponse } = await requestJson(`${baseUrl}/api/resend-verification`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: customerPending.user.email }),
    });
    assert.equal(resendResponse.status, 429);
    const { response: unverifiedLoginResponse } = await requestJson(`${baseUrl}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            email: "customer@example.test",
            password: "customer-password",
        }),
    });
    assert.equal(unverifiedLoginResponse.status, 403);
    const incorrectCode = customerPending.emailCode === "000000" ? "000001" : "000000";
    const { response: incorrectVerificationResponse } = await verifyAccount(
        baseUrl,
        customerPending,
        { emailCode: incorrectCode }
    );
    assert.equal(incorrectVerificationResponse.status, 400);
    const { response: customerVerificationResponse, body: customerResult } =
        await verifyAccount(baseUrl, customerPending);
    assert.equal(customerVerificationResponse.status, 200);

    const fundiPending = await registerPendingAccount(baseUrl, notificationsFile, {
            fullName: "Test Fundi",
            email: "fundi@example.test",
            phone: "0711111111",
            accountType: "fundi",
            skill: "Electrical services",
            password: "fundi-password",
    });
    const { response: fundiVerificationResponse, body: fundiResult } =
        await verifyAccount(baseUrl, fundiPending);
    assert.equal(fundiVerificationResponse.status, 200);

    const otherFundiPending = await registerPendingAccount(baseUrl, notificationsFile, {
            fullName: "Other Fundi",
            email: "other-fundi@example.test",
            phone: "0722222222",
            accountType: "fundi",
            skill: "Plumbing",
            password: "other-fundi-password",
    });
    const { response: otherFundiVerificationResponse, body: otherFundiResult } =
        await verifyAccount(baseUrl, otherFundiPending);
    assert.equal(otherFundiVerificationResponse.status, 200);

    const customer = customerResult.user;
    const fundi = fundiResult.user;
    assert.equal(customer.accountType, "customer");
    assert.equal(fundi.skill, "Electrical services");
    assert.equal(typeof customerResult.token, "string");
    assert.equal(typeof fundiResult.token, "string");

    const savedUsers = JSON.parse(await fs.readFile(path.join(dataDirectory, "users.json"), "utf8"));
    delete savedUsers.find((user) => user.id === customer.id).isVerified;
    await fs.writeFile(path.join(dataDirectory, "users.json"), JSON.stringify(savedUsers), "utf8");
    const { response: loginResponse, body: loginResult } = await requestJson(`${baseUrl}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            email: "CUSTOMER@example.test",
            password: "customer-password",
        }),
    });
    assert.equal(loginResponse.status, 200);
    assert.equal(loginResult.user.id, customer.id);
    assert.equal(typeof loginResult.token, "string");

    const sampleImage = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r9sAAAAASUVORK5CYII=",
        "base64"
    );
    const { response: unauthenticatedPortfolioResponse } = await requestJson(`${baseUrl}/api/fundi/media`);
    assert.equal(unauthenticatedPortfolioResponse.status, 401);

    const { response: customerUploadResponse } = await requestJson(`${baseUrl}/api/fundi/media`, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${customerResult.token}`,
            "Content-Type": "image/png",
        },
        body: sampleImage,
    });
    assert.equal(customerUploadResponse.status, 403);

    const { response: invalidPortfolioUploadResponse } = await requestJson(`${baseUrl}/api/fundi/media`, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${fundiResult.token}`,
            "Content-Type": "image/jpeg",
        },
        body: sampleImage,
    });
    assert.equal(invalidPortfolioUploadResponse.status, 400);

    const { response: uploadResponse, body: uploadResult } = await requestJson(`${baseUrl}/api/fundi/media`, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${fundiResult.token}`,
            "Content-Type": "image/png",
            "X-File-Name": encodeURIComponent("electrical work.png"),
        },
        body: sampleImage,
    });
    assert.equal(uploadResponse.status, 201);
    assert.equal(uploadResult.media.kind, "image");
    assert.equal(uploadResult.media.fileName, "electrical work.png");

    const { response: ownPortfolioResponse, body: ownPortfolioResult } = await requestJson(
        `${baseUrl}/api/fundi/media`,
        { headers: { Authorization: `Bearer ${fundiResult.token}` } }
    );
    assert.equal(ownPortfolioResponse.status, 200);
    assert.equal(ownPortfolioResult.media.length, 1);
    assert.equal("size" in ownPortfolioResult.media[0], false);

    const ownFileResponse = await fetch(`${baseUrl}/api/fundi/media/${uploadResult.media.id}`, {
        headers: { Authorization: `Bearer ${fundiResult.token}` },
    });
    assert.equal(ownFileResponse.status, 200);
    assert.deepEqual(Buffer.from(await ownFileResponse.arrayBuffer()), sampleImage);
    assert.equal(ownFileResponse.headers.get("cache-control"), "private, no-store");

    const { response: selectedPortfolioResponse, body: selectedPortfolioResult } = await requestJson(
        `${baseUrl}/api/fundis/${encodeURIComponent(fundi.id)}/media`,
        { headers: { Authorization: `Bearer ${customerResult.token}` } }
    );
    assert.equal(selectedPortfolioResponse.status, 200);
    assert.equal(selectedPortfolioResult.media.length, 1);

    const selectedFileResponse = await fetch(
        `${baseUrl}/api/fundis/${encodeURIComponent(fundi.id)}/media/${uploadResult.media.id}`,
        { headers: { Authorization: `Bearer ${customerResult.token}` } }
    );
    assert.equal(selectedFileResponse.status, 200);
    assert.deepEqual(Buffer.from(await selectedFileResponse.arrayBuffer()), sampleImage);

    const sampleVideo = Buffer.from("000000186674797069736f6d", "hex");
    const { response: videoUploadResponse, body: videoUploadResult } = await requestJson(
        `${baseUrl}/api/fundi/media`,
        {
            method: "POST",
            headers: {
                Authorization: `Bearer ${fundiResult.token}`,
                "Content-Type": "video/mp4",
                "X-File-Name": encodeURIComponent("work-video.mp4"),
            },
            body: sampleVideo,
        }
    );
    assert.equal(videoUploadResponse.status, 201);
    const { response: galleryResponse, body: galleryResult } = await requestJson(`${baseUrl}/api/gallery`);
    assert.equal(galleryResponse.status, 200);
    assert.equal(galleryResult.photos.length, 1);
    assert.equal(galleryResult.photos[0].fundiName, fundi.fullName);
    assert.equal("email" in galleryResult.photos[0], false);
    assert.equal("fileName" in galleryResult.photos[0], false);
    const galleryImageResponse = await fetch(`${baseUrl}${galleryResult.photos[0].url}`);
    assert.equal(galleryImageResponse.status, 200);
    assert.equal(galleryImageResponse.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await galleryImageResponse.arrayBuffer()), sampleImage);
    const galleryVideoResponse = await fetch(
        `${baseUrl}/api/gallery/${encodeURIComponent(fundi.id)}/${encodeURIComponent(videoUploadResult.media.id)}`
    );
    assert.equal(galleryVideoResponse.status, 404);
    const { response: videoDeleteResponse } = await requestJson(
        `${baseUrl}/api/fundi/media/${videoUploadResult.media.id}`,
        { method: "DELETE", headers: { Authorization: `Bearer ${fundiResult.token}` } }
    );
    assert.equal(videoDeleteResponse.status, 200);

    const { response: wrongRolePortfolioResponse } = await requestJson(
        `${baseUrl}/api/fundis/${encodeURIComponent(fundi.id)}/media`,
        { headers: { Authorization: `Bearer ${fundiResult.token}` } }
    );
    assert.equal(wrongRolePortfolioResponse.status, 403);
    const { response: otherFundiPortfolioResponse, body: otherFundiPortfolioResult } = await requestJson(
        `${baseUrl}/api/fundi/media`,
        { headers: { Authorization: `Bearer ${otherFundiResult.token}` } }
    );
    assert.equal(otherFundiPortfolioResponse.status, 200);
    assert.equal(otherFundiPortfolioResult.media.length, 0);

    const { response: deleteResponse } = await requestJson(
        `${baseUrl}/api/fundi/media/${uploadResult.media.id}`,
        {
            method: "DELETE",
            headers: { Authorization: `Bearer ${fundiResult.token}` },
        }
    );
    assert.equal(deleteResponse.status, 200);
    const { body: emptyGalleryResult } = await requestJson(`${baseUrl}/api/gallery`);
    assert.equal(emptyGalleryResult.photos.length, 0);
    const { body: deletedPortfolioResult } = await requestJson(
        `${baseUrl}/api/fundis/${encodeURIComponent(fundi.id)}/media`,
        { headers: { Authorization: `Bearer ${customerResult.token}` } }
    );
    assert.equal(deletedPortfolioResult.media.length, 0);

    const { response: unauthorizedResponse } = await requestJson(`${baseUrl}/api/bookings`);
    assert.equal(unauthorizedResponse.status, 401);

    const { response: searchResponse, body: searchResult } = await requestJson(
        `${baseUrl}/api/fundis?skill=electrical`
    );
    assert.equal(searchResponse.status, 200);
    assert.equal(searchResult.fundis.length, 1);
    assert.equal(searchResult.fundis[0].id, fundi.id);
    assert.equal("email" in searchResult.fundis[0], false);

    const { response: invalidBookingResponse } = await requestJson(`${baseUrl}/api/bookings`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${customerResult.token}`,
        },
        body: JSON.stringify({
            fundiId: fundi.id,
            description: "Repair a socket",
            requestedDate: "2026-99-45",
        }),
    });
    assert.equal(invalidBookingResponse.status, 400);

    const { response: createResponse, body: createResult } = await requestJson(`${baseUrl}/api/bookings`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${customerResult.token}`,
        },
        body: JSON.stringify({
            fundiId: fundi.id,
            requestedService: "Electrical outlet repair",
            description: "Repair a socket",
            requestedDate: "",
        }),
    });
    assert.equal(createResponse.status, 201);
    assert.equal(createResult.booking.status, "pending");
    assert.deepEqual(createResult.notifications, {
        customer: { email: "sent", sms: "sent" },
        fundi: { email: "sent", sms: "sent" },
    });

    const { body: customerBookings } = await requestJson(`${baseUrl}/api/bookings`, {
        headers: { Authorization: `Bearer ${customerResult.token}` },
    });
    assert.equal(customerBookings.bookings.length, 1);
    assert.equal(customerBookings.bookings[0].description, "Repair a socket");
    const { body: fundiBookings } = await requestJson(`${baseUrl}/api/bookings`, {
        headers: { Authorization: `Bearer ${fundiResult.token}` },
    });
    assert.equal(fundiBookings.bookings.length, 1);
    assert.equal(fundiBookings.bookings[0].customerName, "Test Customer");
    assert.equal(fundiBookings.bookings[0].requestedService, "Electrical outlet repair");
    assert.equal(fundiBookings.bookings[0].status, "pending");

    const { response: wrongFundiResponse } = await requestJson(
        `${baseUrl}/api/bookings/${createResult.booking.id}/respond`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${otherFundiResult.token}`,
            },
            body: JSON.stringify({ status: "accepted" }),
        }
    );
    assert.equal(wrongFundiResponse.status, 403);

    const { response: acceptResponse, body: acceptResult } = await requestJson(
        `${baseUrl}/api/bookings/${createResult.booking.id}/respond`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${fundiResult.token}`,
            },
            body: JSON.stringify({ status: "accepted" }),
        }
    );
    assert.equal(acceptResponse.status, 200);
    assert.equal(acceptResult.booking.status, "accepted");

    const { response: duplicateResponse } = await requestJson(
        `${baseUrl}/api/bookings/${createResult.booking.id}/respond`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${fundiResult.token}`,
            },
            body: JSON.stringify({ status: "declined" }),
        }
    );
    assert.equal(duplicateResponse.status, 409);

    const { response: customerCompleteResponse } = await requestJson(
        `${baseUrl}/api/bookings/${createResult.booking.id}/complete`,
        { method: "POST", headers: { Authorization: `Bearer ${customerResult.token}` } }
    );
    assert.equal(customerCompleteResponse.status, 403);
    const { response: completeResponse, body: completeResult } = await requestJson(
        `${baseUrl}/api/bookings/${createResult.booking.id}/complete`,
        { method: "POST", headers: { Authorization: `Bearer ${fundiResult.token}` } }
    );
    assert.equal(completeResponse.status, 200);
    assert.equal(completeResult.booking.status, "completed");

    const { response: secondCreateResponse, body: secondCreateResult } = await requestJson(
        `${baseUrl}/api/bookings`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${customerResult.token}`,
            },
            body: JSON.stringify({
                fundiId: fundi.id,
                requestedService: "Electrical outlet repair",
                description: "Repair a second socket",
                requestedDate: "",
            }),
        }
    );
    assert.equal(secondCreateResponse.status, 201);
    const { response: fundiCancelResponse } = await requestJson(
        `${baseUrl}/api/bookings/${secondCreateResult.booking.id}/cancel`,
        { method: "POST", headers: { Authorization: `Bearer ${fundiResult.token}` } }
    );
    assert.equal(fundiCancelResponse.status, 403);
    const { response: cancelResponse, body: cancelResult } = await requestJson(
        `${baseUrl}/api/bookings/${secondCreateResult.booking.id}/cancel`,
        { method: "POST", headers: { Authorization: `Bearer ${customerResult.token}` } }
    );
    assert.equal(cancelResponse.status, 200);
    assert.equal(cancelResult.booking.status, "cancelled");

    const savedBookings = JSON.parse(await fs.readFile(path.join(dataDirectory, "bookings.json"), "utf8"));
    assert.equal(savedBookings[0].status, "completed");
    assert.equal(savedBookings[1].status, "cancelled");
});
