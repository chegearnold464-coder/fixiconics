const fundiRequestsList = document.getElementById("fundiRequestsList");
const fundiJobsList = document.getElementById("fundiJobsList");
const fundiRequestMessage = document.getElementById("fundiRequestMessage");
const portfolioMediaInput = document.getElementById("portfolioMediaInput");
const portfolioConsent = document.getElementById("portfolioConsent");
const portfolioMessage = document.getElementById("portfolioMessage");
const portfolioMediaList = document.getElementById("portfolioMediaList");
const startPortfolioRecording = document.getElementById("startPortfolioRecording");
const stopPortfolioRecording = document.getElementById("stopPortfolioRecording");
const portfolioRecordingPreview = document.getElementById("portfolioRecordingPreview");
const maxPortfolioUploadBytes = 20 * 1024 * 1024;
const allowedPortfolioTypes = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "video/mp4",
    "video/webm",
]);
let fundi;
let fundiToken = "";
let fundiBookingsRequest = null;
let portfolioMediaRequest = null;
let portfolioRecording;
let portfolioRecordingStream;
let portfolioRecordingTimer;
let portfolioPreviewUrl = "";
let portfolioIsUploading = false;
const portfolioObjectUrls = new Set();

function createTextElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    return element;
}

function setRequestMessage(message, isError) {
    fundiRequestMessage.textContent = message;
    fundiRequestMessage.classList.toggle("error", Boolean(isError));
}

function readFundi() {
    try {
        const savedUser = sessionStorage.getItem("fixiconicsUser");
        fundiToken = sessionStorage.getItem("fixiconicsToken") || "";
        const user = savedUser ? JSON.parse(savedUser) : null;
        if (user && user.accountType === "fundi" && typeof user.id === "string" && fundiToken) {
            return user;
        }
    } catch (error) {
        console.error("Could not load the fundi account.", error);
    }
    window.location.href = "login.html";
    return null;
}

function createBookingCard(booking, allowResponse, allowCompletion = false) {
    const card = document.createElement("article");
    card.className = "booking-card";
    card.append(
        createTextElement("h3", "", booking.customerName),
        createTextElement("p", "booking-card-skill", booking.requestedService
            ? `Requested service: ${booking.requestedService}`
            : booking.skill),
        createTextElement("p", "", booking.description),
        createTextElement("p", "booking-card-date", booking.requestedDate
            ? `Preferred date: ${booking.requestedDate}`
            : "No preferred date selected.")
    );
    card.append(createTextElement("span", `booking-status status-${booking.status}`, booking.status));
    if (allowResponse) {
        const actions = document.createElement("div");
        actions.className = "booking-actions";
        ["accepted", "declined"].forEach((status) => {
            const button = createTextElement("button", `booking-action ${status}`, status === "accepted" ? "Accept" : "Decline");
            button.type = "button";
            button.addEventListener("click", () => respondToBooking(booking, status, actions));
            actions.append(button);
        });
        card.append(actions);
    } else if (allowCompletion) {
        const actions = document.createElement("div");
        actions.className = "booking-actions";
        const button = createTextElement("button", "booking-action accepted", "Mark complete");
        button.type = "button";
        button.addEventListener("click", () => completeBooking(booking, button));
        actions.append(button);
        card.append(actions);
    }
    return card;
}

function renderBookings(bookings) {
    const pending = bookings.filter((booking) => booking.status === "pending");
    const accepted = bookings.filter((booking) => booking.status === "accepted");
    const completed = bookings.filter((booking) => booking.status === "completed");
    fundiRequestsList.replaceChildren();
    fundiJobsList.replaceChildren();

    if (pending.length === 0) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.append(
            createTextElement("span", "", "🔧"),
            createTextElement("h3", "", "No job requests yet"),
            createTextElement("p", "", "New customer requests will appear here when customers book your services.")
        );
        fundiRequestsList.append(empty);
    } else {
        pending.forEach((booking) => fundiRequestsList.append(createBookingCard(booking, true)));
    }

    if (accepted.length + completed.length === 0) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.append(
            createTextElement("span", "", "📋"),
            createTextElement("h3", "", "No active jobs"),
            createTextElement("p", "", "Your accepted jobs will appear here while they are in progress.")
        );
        fundiJobsList.append(empty);
    } else {
        accepted.forEach((booking) => fundiJobsList.append(createBookingCard(booking, false, true)));
        completed.forEach((booking) => fundiJobsList.append(createBookingCard(booking, false)));
    }

    document.getElementById("fundiPendingCount").textContent = String(pending.length);
    document.getElementById("fundiActiveCount").textContent = String(accepted.length);
    document.getElementById("fundiCompletedCount").textContent = String(completed.length);
}

async function loadFundiBookings(showLoadingMessage = true) {
    if (fundiBookingsRequest) {
        await fundiBookingsRequest;
        return;
    }
    if (showLoadingMessage) {
        setRequestMessage("Loading booking requests...", false);
    }
    fundiBookingsRequest = (async function() {
        try {
            const response = await fetch("/api/bookings", {
                headers: { Authorization: `Bearer ${fundiToken}` },
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || "Could not load booking requests.");
            }
            if (showLoadingMessage || fundiRequestMessage.classList.contains("error")) {
                setRequestMessage("", false);
            }
            renderBookings(result.bookings);
        } catch (error) {
            console.error("Could not load fundi booking requests.", error);
            setRequestMessage(error.message || "Could not load booking requests.", true);
        }
    })();
    try {
        await fundiBookingsRequest;
    } finally {
        fundiBookingsRequest = null;
    }
}

async function completeBooking(booking, button) {
    button.disabled = true;
    setRequestMessage("Marking this job complete...", false);
    try {
        const response = await fetch(`/api/bookings/${encodeURIComponent(booking.id)}/complete`, {
            method: "POST",
            headers: { Authorization: `Bearer ${fundiToken}` },
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not complete this job.");
        await loadFundiBookings();
        setRequestMessage(
            result.notificationWarning || "Job marked complete.",
            Boolean(result.notificationWarning)
        );
    } catch (error) {
        console.error("Could not complete booking.", error);
        setRequestMessage(error.message || "Could not complete this job.", true);
        button.disabled = false;
    }
}

async function respondToBooking(booking, status, actions) {
    const buttons = actions.querySelectorAll("button");
    buttons.forEach((button) => {
        button.disabled = true;
    });
    setRequestMessage("Updating booking request...", false);
    try {
        const response = await fetch(`/api/bookings/${encodeURIComponent(booking.id)}/respond`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${fundiToken}`,
            },
            body: JSON.stringify({ status }),
        });
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || "Could not update this booking.");
        }
        await loadFundiBookings();
        setRequestMessage(
            result.notificationWarning || `Booking ${status}.`,
            Boolean(result.notificationWarning)
        );
    } catch (error) {
        console.error("Could not respond to booking request.", error);
        setRequestMessage(error.message || "Could not update this booking.", true);
        buttons.forEach((button) => {
            button.disabled = false;
        });
    }
}

function setPortfolioMessage(message, isError) {
    portfolioMessage.textContent = message;
    portfolioMessage.classList.toggle("error", Boolean(isError));
}

function clearPortfolioObjectUrls() {
    portfolioObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    portfolioObjectUrls.clear();
}

function stopPortfolioCamera() {
    if (portfolioRecordingTimer) {
        window.clearTimeout(portfolioRecordingTimer);
        portfolioRecordingTimer = null;
    }
    if (portfolioRecordingStream) {
        portfolioRecordingStream.getTracks().forEach((track) => track.stop());
        portfolioRecordingStream = null;
    }
}

async function loadPortfolioMedia() {
    if (portfolioMediaRequest) {
        await portfolioMediaRequest;
        return;
    }
    portfolioMediaRequest = (async function() {
        clearPortfolioObjectUrls();
        portfolioMediaList.replaceChildren();
        setPortfolioMessage("Loading your work samples...", false);
        try {
            const response = await fetch("/api/fundi/media", {
                headers: { Authorization: `Bearer ${fundiToken}` },
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || "Could not load your work samples.");
            }
            if (result.media.length === 0) {
                setPortfolioMessage("No work samples uploaded yet.", false);
                return;
            }
            for (const media of result.media) {
                const fileResponse = await fetch(`/api/fundi/media/${encodeURIComponent(media.id)}`, {
                    headers: { Authorization: `Bearer ${fundiToken}` },
                });
                if (!fileResponse.ok) {
                    const errorResult = await fileResponse.json();
                    throw new Error(errorResult.error || `Could not load ${media.fileName}.`);
                }
                const mediaUrl = URL.createObjectURL(await fileResponse.blob());
                portfolioObjectUrls.add(mediaUrl);
                const card = document.createElement("article");
                card.className = "portfolio-media-card";
                const preview = document.createElement(media.kind === "video" ? "video" : "img");
                if (media.kind === "video") {
                    preview.controls = true;
                    preview.playsInline = true;
                } else {
                    preview.alt = `Work sample: ${media.fileName}`;
                }
                preview.src = mediaUrl;
                const name = createTextElement("p", "", media.fileName);
                const removeButton = createTextElement("button", "", "Remove");
                removeButton.type = "button";
                removeButton.addEventListener("click", () => deletePortfolioMedia(media, removeButton));
                card.append(preview, name, removeButton);
                portfolioMediaList.append(card);
            }
            setPortfolioMessage(`${result.media.length} of 12 work samples in your portfolio.`, false);
        } catch (error) {
            console.error("Could not load fundi portfolio media.", error);
            setPortfolioMessage(error.message || "Could not load your work samples.", true);
        }
    })();
    try {
        await portfolioMediaRequest;
    } finally {
        portfolioMediaRequest = null;
    }
}

async function deletePortfolioMedia(media, button) {
    button.disabled = true;
    setPortfolioMessage(`Removing ${media.fileName}...`, false);
    try {
        const response = await fetch(`/api/fundi/media/${encodeURIComponent(media.id)}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${fundiToken}` },
        });
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || "Could not remove this work sample.");
        }
        await loadPortfolioMedia();
    } catch (error) {
        console.error("Could not delete fundi portfolio media.", error);
        setPortfolioMessage(error.message || "Could not remove this work sample.", true);
        button.disabled = false;
    }
}

async function uploadPortfolioFile(file, fileName) {
    const contentType = (file.type || "").split(";")[0].toLowerCase();
    if (!allowedPortfolioTypes.has(contentType)) {
        setPortfolioMessage("Choose a JPEG, PNG or WebP photo, or an MP4 or WebM video.", true);
        return false;
    }
    if (file.size === 0 || file.size > maxPortfolioUploadBytes) {
        setPortfolioMessage("Choose a non-empty photo or video that is 20 MB or smaller.", true);
        return false;
    }
    if (!portfolioConsent.checked) {
        setPortfolioMessage("Confirm that you have permission to share this work and that photos will be public before uploading.", true);
        return false;
    }

    portfolioIsUploading = true;
    portfolioMediaInput.disabled = true;
    startPortfolioRecording.disabled = true;
    setPortfolioMessage(`Uploading ${fileName}...`, false);
    try {
        const response = await fetch("/api/fundi/media", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${fundiToken}`,
                "Content-Type": contentType,
                "X-File-Name": encodeURIComponent(fileName),
            },
            body: file,
        });
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || "Could not upload this work sample.");
        }
        await loadPortfolioMedia();
        setPortfolioMessage(
            contentType.startsWith("image/")
                ? "Photo uploaded and added to the public Fixiconics gallery."
                : "Video uploaded. Customers can view it after selecting your profile.",
            false
        );
        return true;
    } catch (error) {
        console.error("Could not upload fundi portfolio media.", error);
        setPortfolioMessage(error.message || "Could not upload this work sample.", true);
        return false;
    } finally {
        portfolioIsUploading = false;
        portfolioMediaInput.disabled = false;
        startPortfolioRecording.disabled = false;
    }
}

async function beginPortfolioRecording() {
    if (!portfolioConsent.checked) {
        setPortfolioMessage("Confirm that you have permission to share this work and that photos will be public before recording.", true);
        return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
        setPortfolioMessage("Video recording is not supported by this browser. You can upload a video instead.", true);
        return;
    }

    startPortfolioRecording.disabled = true;
    setPortfolioMessage("Requesting camera and microphone access...", false);
    try {
        portfolioRecordingStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
        const supportedTypes = [
            "video/webm;codecs=vp9,opus",
            "video/webm;codecs=vp8,opus",
            "video/webm",
            "video/mp4",
        ];
        const mimeType = supportedTypes.find((type) => MediaRecorder.isTypeSupported(type));
        portfolioRecording = mimeType
            ? new MediaRecorder(portfolioRecordingStream, { mimeType })
            : new MediaRecorder(portfolioRecordingStream);
        const chunks = [];
        let recordingSize = 0;
        portfolioRecording.addEventListener("dataavailable", (event) => {
            if (event.data.size > 0) {
                chunks.push(event.data);
                recordingSize += event.data.size;
                if (recordingSize > maxPortfolioUploadBytes && portfolioRecording.state === "recording") {
                    setPortfolioMessage("Recording reached the 20 MB limit and will stop now.", true);
                    portfolioRecording.stop();
                }
            }
        });
        portfolioRecording.addEventListener("error", (event) => {
            console.error("Video recording failed.", event.error);
            setPortfolioMessage("The video recording failed. Check camera permissions and try again.", true);
            stopPortfolioCamera();
        });
        portfolioRecording.addEventListener("stop", async () => {
            stopPortfolioCamera();
            startPortfolioRecording.disabled = false;
            stopPortfolioRecording.disabled = true;
            if (chunks.length === 0) {
                setPortfolioMessage("No video was recorded. Try recording again.", true);
                return;
            }
            const contentType = (portfolioRecording.mimeType || "video/webm").split(";")[0].toLowerCase();
            const video = new Blob(chunks, { type: contentType });
            if (video.size > maxPortfolioUploadBytes) {
                setPortfolioMessage("This recording is over 20 MB. Record a shorter video and try again.", true);
                return;
            }
            if (portfolioPreviewUrl) URL.revokeObjectURL(portfolioPreviewUrl);
            portfolioPreviewUrl = URL.createObjectURL(video);
            portfolioRecordingPreview.src = portfolioPreviewUrl;
            portfolioRecordingPreview.hidden = false;
            await uploadPortfolioFile(video, `work-video-${new Date().toISOString().replace(/[:.]/g, "-")}.${contentType === "video/mp4" ? "mp4" : "webm"}`);
        });
        if (portfolioPreviewUrl) {
            URL.revokeObjectURL(portfolioPreviewUrl);
            portfolioPreviewUrl = "";
        }
        portfolioRecordingPreview.pause();
        portfolioRecordingPreview.removeAttribute("src");
        portfolioRecordingPreview.load();
        portfolioRecordingPreview.hidden = true;
        portfolioRecording.start(1000);
        stopPortfolioRecording.disabled = false;
        setPortfolioMessage("Recording started. It will stop automatically after 60 seconds.", false);
        portfolioRecordingTimer = window.setTimeout(() => {
            if (portfolioRecording && portfolioRecording.state === "recording") {
                setPortfolioMessage("Maximum recording time reached. Uploading your video...", false);
                portfolioRecording.stop();
            }
        }, 60000);
    } catch (error) {
        stopPortfolioCamera();
        startPortfolioRecording.disabled = false;
        console.error("Could not start video recording.", error);
        setPortfolioMessage(error.message || "Could not access your camera or microphone.", true);
    }
}

function endPortfolioRecording() {
    if (portfolioRecording && portfolioRecording.state === "recording") {
        portfolioRecording.stop();
    }
}

fundi = readFundi();
if (fundi) {
    document.querySelectorAll("[data-logout]").forEach((link) => {
        link.addEventListener("click", () => {
            sessionStorage.removeItem("fixiconicsUser");
            sessionStorage.removeItem("fixiconicsToken");
        });
    });
    loadFundiBookings();
    portfolioMediaInput.addEventListener("change", async () => {
        const [file] = portfolioMediaInput.files;
        if (file) await uploadPortfolioFile(file, file.name);
        portfolioMediaInput.value = "";
    });
    startPortfolioRecording.addEventListener("click", beginPortfolioRecording);
    stopPortfolioRecording.addEventListener("click", endPortfolioRecording);
    loadPortfolioMedia();
    window.setInterval(() => {
        if (!document.hidden) {
            loadFundiBookings(false);
        }
    }, 15000);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) {
            loadFundiBookings(false);
        }
    });
    window.addEventListener("beforeunload", () => {
        if (portfolioRecording && portfolioRecording.state === "recording") {
            portfolioRecording.stop();
        }
        stopPortfolioCamera();
        clearPortfolioObjectUrls();
        if (portfolioPreviewUrl) URL.revokeObjectURL(portfolioPreviewUrl);
    });
}
