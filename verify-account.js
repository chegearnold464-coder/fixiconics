const verificationForm = document.getElementById("verificationForm");
const verificationEmail = document.getElementById("verificationEmail");
const verificationMessage = document.getElementById("verificationMessage");
const resendVerificationButton = document.getElementById("resendVerification");

function setVerificationMessage(message, isError = false) {
    verificationMessage.textContent = message;
    verificationMessage.style.color = isError ? "red" : "#07966d";
}

try {
    const pending = sessionStorage.getItem("fixiconicsPendingVerification");
    if (pending) {
        const account = JSON.parse(pending);
        verificationEmail.value = account.email || "";
        if (account.deliveryWarning) setVerificationMessage(account.deliveryWarning, true);
    }
} catch (error) {
    console.error("Could not load pending verification details.", error);
    setVerificationMessage("Enter the email and phone number used to register.", true);
}

verificationForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submitButton = verificationForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    setVerificationMessage("Verifying your email...");
    try {
        const response = await fetch("/api/verify-account", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: verificationEmail.value.trim(),
                emailCode: document.getElementById("emailCode").value.trim()
            })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not verify this account.");
        if (!result.user || typeof result.token !== "string") {
            throw new Error("The server did not return valid account data.");
        }

        sessionStorage.setItem("fixiconicsUser", JSON.stringify(result.user));
        sessionStorage.setItem("fixiconicsToken", result.token);
        sessionStorage.removeItem("fixiconicsPendingVerification");
        setVerificationMessage(result.notificationWarning || "Account verified. Opening your dashboard...",
            Boolean(result.notificationWarning));
        window.setTimeout(() => {
            window.location.href = result.user.accountType === "fundi"
                ? "fundi-dashboard.html"
                : "customer-dashboard.html";
        }, 900);
    } catch (error) {
        console.error("Account verification failed.", error);
        setVerificationMessage(error.message || "Could not verify this account.", true);
    } finally {
        submitButton.disabled = false;
    }
});

resendVerificationButton.addEventListener("click", async () => {
    resendVerificationButton.disabled = true;
    setVerificationMessage("Requesting a new verification email...");
    try {
        const response = await fetch("/api/resend-verification", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: verificationEmail.value.trim()
            })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not resend the verification email.");
        setVerificationMessage(result.deliveryWarning || result.message || "A new code has been sent to your email.",
            Boolean(result.deliveryWarning));
    } catch (error) {
        console.error("Could not resend the verification email.", error);
        setVerificationMessage(error.message || "Could not resend the verification email.", true);
    } finally {
        resendVerificationButton.disabled = false;
    }
});
