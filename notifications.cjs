const nodemailer = require("nodemailer");

const emailReady = () => Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);

function assertVerificationReady() {
  if (emailReady()) return;

  console.error("Email account verification is unavailable; configure Gmail SMTP.");
  const error = new Error("Email delivery is not configured. Please contact the site owner.");
  error.status = 503;
  throw error;
}

function normalizeKenyanPhone(phone) {
  const compact = phone.replace(/[\s()-]/g, "");
  if (/^0[17]\d{8}$/.test(compact)) return `+254${compact.slice(1)}`;
  if (/^254[17]\d{8}$/.test(compact)) return `+${compact}`;
  if (/^\+254[17]\d{8}$/.test(compact)) return compact;
  return "";
}

async function sendEmail(to, subject, text) {
  const user = process.env.GMAIL_USER;
  const password = process.env.GMAIL_APP_PASSWORD;
  if (!user || !password) throw new Error("Gmail SMTP is not configured.");

  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass: password.replace(/\s/g, "") },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
  await transporter.sendMail({
    from: process.env.GMAIL_FROM || user,
    to,
    subject,
    text,
  });
}

async function sendSms(to, message) {
  const username = process.env.AT_USERNAME;
  const apiKey = process.env.AT_API_KEY;
  if (!username || !apiKey) throw new Error("Africa's Talking SMS is not configured.");

  const recipient = normalizeKenyanPhone(to);
  if (!recipient) throw new Error("The recipient phone number is not a valid Kenyan mobile number.");
  const environment = process.env.AT_ENV || "sandbox";
  if (!["sandbox", "production"].includes(environment)) {
    throw new Error("AT_ENV must be either sandbox or production.");
  }

  const endpoint = environment === "sandbox"
    ? "https://api.sandbox.africastalking.com/version1/messaging"
    : "https://api.africastalking.com/version1/messaging";
  const body = new URLSearchParams({ username, to: recipient, message });
  if (process.env.AT_SENDER_ID) body.set("from", process.env.AT_SENDER_ID);

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      apiKey,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
    signal: AbortSignal.timeout(10000),
  });
  const responseText = await response.text();
  let result;
  try {
    result = JSON.parse(responseText);
  } catch {
    throw new Error(`Africa's Talking returned an invalid response (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    throw new Error(`Africa's Talking rejected the SMS (HTTP ${response.status}).`);
  }

  const recipients = result.SMSMessageData && result.SMSMessageData.Recipients;
  const accepted = Array.isArray(recipients) && recipients.some((item) =>
    Number(item.statusCode) === 101 || item.status === "Success"
  );
  if (!accepted) {
    throw new Error("Africa's Talking did not accept the SMS.");
  }
}

async function deliver(channel, action) {
  try {
    await action();
    return "sent";
  } catch (error) {
    console.error(`${channel} notification delivery failed:`, error.message);
    return "failed";
  }
}

async function sendContactNotification(user, subject, emailText, smsText) {
  const [email, sms] = await Promise.all([
    deliver("Email", () => sendEmail(user.email, subject, emailText)),
    deliver("SMS", () => sendSms(user.phone, smsText)),
  ]);
  return { email, sms };
}

async function sendVerificationCode(user, emailCode) {
  const expiry = "This code expires in 10 minutes.";
  const email = await deliver(
    "Email",
    () => sendEmail(
      user.email,
      "Verify your Fixiconics account",
      `Hello ${user.fullName},\n\nYour email verification code is ${emailCode}.\n${expiry}\n\nIf you did not create this account, you can ignore this message.`
    )
  );
  return { email };
}

async function sendUserNotification(user, subject, message) {
  return sendContactNotification(
    user,
    subject,
    `Hello ${user.fullName},\n\n${message}\n\nFixiconics`,
    `Fixiconics: ${message}`
  );
}

async function sendOwnerNotification(subject, message) {
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PHONE) {
    console.error("Site-owner alerts are not fully configured; set ADMIN_EMAIL and ADMIN_PHONE.");
  }
  const email = process.env.ADMIN_EMAIL
    ? await deliver("Owner email", () => sendEmail(process.env.ADMIN_EMAIL, subject, message))
    : "not_configured";
  const phone = process.env.ADMIN_PHONE
    ? await deliver("Owner SMS", () => sendSms(process.env.ADMIN_PHONE, message))
    : "not_configured";
  return { email, sms: phone };
}

module.exports = {
  assertVerificationReady,
  normalizeKenyanPhone,
  sendOwnerNotification,
  sendUserNotification,
  sendVerificationCode,
};
