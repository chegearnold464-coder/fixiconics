const loginForm = document.getElementById("loginForm");
const loginMessage = document.getElementById("loginMessage");

function setLoginMessage(message, isError) {
    loginMessage.textContent = message;
    loginMessage.classList.toggle("error", Boolean(isError));
}

loginForm.addEventListener("submit", async function(event) {
    event.preventDefault();
    setLoginMessage("Signing in...", false);

    const payload = {
        email: document.getElementById("loginEmail").value.trim(),
        password: document.getElementById("loginPassword").value
    };

    try {
        const response = await fetch("/api/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });
        const result = await response.json();
        if (!response.ok) {
            setLoginMessage(result.error || "Could not log in. Check your details and try again.", true);
            return;
        }
        if (!result.user || typeof result.token !== "string") {
            setLoginMessage("The server did not return valid account data.", true);
            return;
        }

        sessionStorage.setItem("fixiconicsUser", JSON.stringify(result.user));
        sessionStorage.setItem("fixiconicsToken", result.token);
        if (result.user.accountType !== "customer") {
            sessionStorage.removeItem("fixiconics.pendingSearch");
            sessionStorage.removeItem("fixiconics.pendingFundi");
            window.location.href = "fundi-dashboard.html";
        } else {
            window.location.href = "customer-dashboard.html";
        }
    } catch (error) {
        console.error("Login request failed:", error);
        setLoginMessage("Could not reach the server. Make sure it is running and try again.", true);
    }
});

document.getElementById("forgotPassword").addEventListener("click", function(event) {
    event.preventDefault();
    setLoginMessage("Password recovery is not available yet. Please contact support.", true);
});
