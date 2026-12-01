const customerWelcome = document.getElementById("customerWelcome");
const customerSearchForm = document.getElementById("fundiSearchForm");
const customerSearchInput = document.getElementById("fundiSearchInput");
const fundiResults = document.getElementById("fundiResults");
const fundiSearchMessage = document.getElementById("fundiSearchMessage");
const customerBookingsList = document.getElementById("customerBookingsList");
const customerBookingsEmpty = document.getElementById("customerBookingsEmpty");
const customerBookingMessage = document.getElementById("customerBookingMessage");
const fundiProfileDialog = document.getElementById("fundiProfileDialog");
const bookingForm = document.getElementById("bookingForm");
const bookingMessage = document.getElementById("bookingMessage");
const bookingDescription = document.getElementById("bookingDescription");
const bookingDate = document.getElementById("bookingDate");
const bookingFundiId = document.getElementById("bookingFundiId");
const fundiPortfolioMessage = document.getElementById("fundiPortfolioMessage");
const fundiPortfolioMedia = document.getElementById("fundiPortfolioMedia");
let customer;
let customerToken = "";
let selectedFundi;
let requestedService = "";
let selectedPortfolioRequest;
let selectedPortfolioGeneration = 0;
const selectedPortfolioObjectUrls = new Set();

function setMessage(element, message, isError) {
    element.textContent = message;
    element.classList.toggle("error", Boolean(isError));
}

function createTextElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    return element;
}

function readCustomer() {
    try {
        const savedUser = sessionStorage.getItem("fixiconicsUser");
        customerToken = sessionStorage.getItem("fixiconicsToken") || "";
        const user = savedUser ? JSON.parse(savedUser) : null;
        if (user && user.accountType === "customer" && typeof user.id === "string" && customerToken) {
            return user;
        }
    } catch (error) {
        console.error("Could not load the customer account.", error);
    }
    window.location.href = "login.html";
    return null;
}

function clearSelectedFundiPortfolio() {
    selectedPortfolioGeneration += 1;
    selectedPortfolioObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    selectedPortfolioObjectUrls.clear();
    fundiPortfolioMedia.replaceChildren();
}

async function loadSelectedFundiPortfolio(fundi) {
    if (selectedPortfolioRequest) {
        await selectedPortfolioRequest;
    }
    clearSelectedFundiPortfolio();
    const requestGeneration = selectedPortfolioGeneration;
    setMessage(fundiPortfolioMessage, "Loading this fundi's work samples...", false);
    selectedPortfolioRequest = (async function() {
        try {
            const response = await fetch(`/api/fundis/${encodeURIComponent(fundi.id)}/media`, {
                headers: { Authorization: `Bearer ${customerToken}` },
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || "Could not load this fundi's work samples.");
            }
            if (
                requestGeneration !== selectedPortfolioGeneration ||
                !selectedFundi ||
                selectedFundi.id !== fundi.id ||
                !fundiProfileDialog.open
            ) return;
            if (result.media.length === 0) {
                setMessage(fundiPortfolioMessage, "This fundi has not added work samples yet.", false);
                return;
            }

            for (const media of result.media) {
                const fileResponse = await fetch(
                    `/api/fundis/${encodeURIComponent(fundi.id)}/media/${encodeURIComponent(media.id)}`,
                    { headers: { Authorization: `Bearer ${customerToken}` } }
                );
                if (!fileResponse.ok) {
                    const errorResult = await fileResponse.json();
                    throw new Error(errorResult.error || `Could not load ${media.fileName}.`);
                }
                const mediaUrl = URL.createObjectURL(await fileResponse.blob());
                if (
                    requestGeneration !== selectedPortfolioGeneration ||
                    !selectedFundi ||
                    selectedFundi.id !== fundi.id ||
                    !fundiProfileDialog.open
                ) {
                    URL.revokeObjectURL(mediaUrl);
                    return;
                }
                selectedPortfolioObjectUrls.add(mediaUrl);
                const card = document.createElement("article");
                card.className = "portfolio-media-card";
                const preview = document.createElement(media.kind === "video" ? "video" : "img");
                if (media.kind === "video") {
                    preview.controls = true;
                    preview.playsInline = true;
                } else {
                    preview.alt = `Work sample from ${fundi.fullName}: ${media.fileName}`;
                }
                preview.src = mediaUrl;
                card.append(preview, createTextElement("p", "", media.fileName));
                fundiPortfolioMedia.append(card);
            }
            if (
                requestGeneration === selectedPortfolioGeneration &&
                selectedFundi &&
                selectedFundi.id === fundi.id &&
                fundiProfileDialog.open
            ) {
                setMessage(fundiPortfolioMessage, "Work samples shared by this fundi.", false);
            }
        } catch (error) {
            console.error("Could not load selected fundi portfolio media.", error);
            if (
                requestGeneration === selectedPortfolioGeneration &&
                selectedFundi &&
                selectedFundi.id === fundi.id &&
                fundiProfileDialog.open
            ) {
                setMessage(fundiPortfolioMessage, error.message || "Could not load this fundi's work samples.", true);
            }
        } finally {
            selectedPortfolioRequest = null;
        }
    })();
    await selectedPortfolioRequest;
}

function showFundiProfile(fundi) {
    selectedFundi = fundi;
    document.getElementById("selectedFundiName").textContent = fundi.fullName;
    document.getElementById("selectedFundiSkill").textContent = fundi.skill;
    document.getElementById("selectedRequestedService").textContent =
        requestedService || "Describe the service you need below.";
    bookingFundiId.value = fundi.id;
    bookingDescription.value = "";
    bookingDate.value = "";
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    bookingDate.min = `${yyyy}-${mm}-${dd}`;
    setMessage(bookingMessage, "", false);
    fundiProfileDialog.showModal();
    loadSelectedFundiPortfolio(fundi);
}

function renderFundis(fundis, focusFundiId) {
    fundiResults.replaceChildren();
    if (fundis.length === 0) {
        setMessage(fundiSearchMessage, "No fundis match that skill yet. Try another service.", false);
        return;
    }

    setMessage(
        fundiSearchMessage,
        `${fundis.length} ${fundis.length === 1 ? "fundi" : "fundis"} found. Select a profile to view details and book.`,
        false
    );
    fundis.forEach((fundi) => {
        const card = document.createElement("article");
        card.className = "dashboard-service-card fundi-result-card";
        card.append(
            createTextElement("span", "fundi-card-icon", "✦"),
            createTextElement("h3", "", fundi.fullName),
            createTextElement("p", "fundi-card-skill", fundi.skill)
        );
        const button = createTextElement("button", "fundi-profile-button", "View profile");
        button.type = "button";
        button.addEventListener("click", () => showFundiProfile(fundi));
        card.append(button);
        fundiResults.append(card);
    });
    const focusedFundi = fundis.find((fundi) => fundi.id === focusFundiId);
    if (focusedFundi) showFundiProfile(focusedFundi);
}

async function loadFundis(query, focusFundiId) {
    requestedService = query.trim();
    fundiResults.replaceChildren();
    setMessage(fundiSearchMessage, "Searching available fundis...", false);
    try {
        const response = await fetch(`/api/fundis?skill=${encodeURIComponent(query)}`);
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || "Could not load fundi profiles.");
        }
        renderFundis(result.fundis, focusFundiId);
    } catch (error) {
        console.error("Could not search fundi profiles.", error);
        setMessage(fundiSearchMessage, error.message || "Could not load fundi profiles.", true);
    }
}
function renderBookings(bookings) {
    customerBookingsList.replaceChildren();
    if (bookings.length === 0) {
        customerBookingsList.append(customerBookingsEmpty);
    }
    bookings.forEach((booking) => {
        const card = document.createElement("article");
        card.className = "booking-card";
        card.append(
            createTextElement("h3", "", booking.fundiName),
            createTextElement("p", "booking-card-skill", booking.skill),
            createTextElement("p", "", booking.description),
            createTextElement("p", "booking-card-date", booking.requestedDate
                ? `Preferred date: ${booking.requestedDate}`
                : "No preferred date selected.")
        );
        const status = createTextElement("span", `booking-status status-${booking.status}`, booking.status);
        card.append(status);
        if (["pending", "accepted"].includes(booking.status)) {
            const actions = document.createElement("div");
            actions.className = "booking-actions";
            const cancelButton = createTextElement("button", "booking-action declined", "Cancel booking");
            cancelButton.type = "button";
            cancelButton.addEventListener("click", () => cancelCustomerBooking(booking, cancelButton));
            actions.append(cancelButton);
            card.append(actions);
        }
        customerBookingsList.append(card);
    });
    document.getElementById("customerTotalBookings").textContent = String(bookings.length);
    document.getElementById("customerActiveBookings").textContent = String(
        bookings.filter((booking) => booking.status === "accepted").length
    );
    document.getElementById("customerCompletedBookings").textContent = String(
        bookings.filter((booking) => booking.status === "completed").length
    );
}

async function cancelCustomerBooking(booking, button) {
    button.disabled = true;
    setMessage(customerBookingMessage, "Cancelling this booking...", false);
    try {
        const response = await fetch(`/api/bookings/${encodeURIComponent(booking.id)}/cancel`, {
            method: "POST",
            headers: { Authorization: `Bearer ${customerToken}` },
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not cancel this booking.");
        const loaded = await loadBookings();
        if (loaded) {
            setMessage(
                customerBookingMessage,
                result.notificationWarning || "Booking cancelled.",
                Boolean(result.notificationWarning)
            );
        }
    } catch (error) {
        console.error("Could not cancel booking.", error);
        setMessage(customerBookingMessage, error.message || "Could not cancel this booking.", true);
        button.disabled = false;
    }
}

async function loadBookings() {
    try {
        const response = await fetch("/api/bookings", {
            headers: { Authorization: `Bearer ${customerToken}` },
        });
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || "Could not load your bookings.");
        }
        setMessage(customerBookingMessage, "", false);
        renderBookings(result.bookings);
        return true;
    } catch (error) {
        console.error("Could not load customer bookings.", error);
        setMessage(customerBookingMessage, error.message || "Could not load your bookings.", true);
        return false;
    }
}

customer = readCustomer();
if (customer) {
    if (typeof customer.fullName === "string" && customer.fullName.trim()) {
        customerWelcome.textContent = `Hello, ${customer.fullName.trim()}!`;
    }
    document.getElementById("customerProfileName").textContent = customer.fullName || "Not provided";
    document.getElementById("customerProfileEmail").textContent = customer.email || "Not provided";
    document.getElementById("customerProfilePhone").textContent = customer.phone || "Not provided";
    fundiProfileDialog.addEventListener("close", () => {
        clearSelectedFundiPortfolio();
        setMessage(fundiPortfolioMessage, "", false);
    });

    customerSearchForm.addEventListener("submit", (event) => {
        event.preventDefault();
        loadFundis(customerSearchInput.value.trim());
    });
    bookingForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!selectedFundi) {
            setMessage(bookingMessage, "Select a fundi profile before requesting a booking.", true);
            return;
        }
        const submitButton = bookingForm.querySelector('button[type="submit"]');
        if (submitButton) submitButton.disabled = true;
        setMessage(bookingMessage, "Sending your booking request...", false);
        try {
            const response = await fetch("/api/bookings", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${customerToken}`,
                },
                body: JSON.stringify({
                    fundiId: selectedFundi.id,
                    requestedService: requestedService || bookingDescription.value.trim(),
                    description: bookingDescription.value.trim(),
                    requestedDate: bookingDate.value,
                }),
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || "Could not send your booking request.");
            }
            setMessage(
                bookingMessage,
                result.notificationWarning || "Request sent. The fundi can now accept or decline it.",
                Boolean(result.notificationWarning)
            );
            bookingDescription.value = "";
            await loadBookings();
        } catch (error) {
            console.error("Could not submit booking request.", error);
            setMessage(bookingMessage, error.message || "Could not send your request.", true);
        } finally {
            if (submitButton) submitButton.disabled = false;
        }
    });

    document.querySelectorAll("[data-logout]").forEach((link) => {
        link.addEventListener("click", () => {
            sessionStorage.removeItem("fixiconicsUser");
            sessionStorage.removeItem("fixiconicsToken");
        });
    });
    const searchParams = new URLSearchParams(window.location.search);
    let pendingSkill = "";
    let pendingFundi = "";
    try {
        pendingSkill = sessionStorage.getItem("fixiconics.pendingSearch") || "";
        pendingFundi = sessionStorage.getItem("fixiconics.pendingFundi") || "";
        sessionStorage.removeItem("fixiconics.pendingSearch");
        sessionStorage.removeItem("fixiconics.pendingFundi");
    } catch (error) {
        console.error("Could not restore the pending fundi search.", error);
    }
    const initialSkill = searchParams.get("skill") || pendingSkill;
    const focusFundiId = searchParams.get("fundi") || pendingFundi;
    customerSearchInput.value = initialSkill;
    if (initialSkill && initialSkill.trim() !== "") {
        loadFundis(initialSkill, focusFundiId);
    }
    loadBookings();
}
