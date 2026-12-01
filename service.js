const serviceTitle = document.getElementById("serviceTitle");
const serviceDescription = document.getElementById("serviceDescription");
const serviceFeatureImage = document.getElementById("serviceFeatureImage");
const serviceFeatureCredit = document.getElementById("serviceFeatureCredit");
const serviceJobList = document.getElementById("serviceJobList");
const serviceGallery = document.getElementById("serviceGallery");
const serviceFundisList = document.getElementById("serviceFundisList");
const serviceFundisMessage = document.getElementById("serviceFundisMessage");
const maxServicePhotos = 10;

function serviceText(tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = value;
    return element;
}

function setServiceMessage(message, isError) {
    serviceFundisMessage.textContent = message;
    serviceFundisMessage.classList.toggle("error", Boolean(isError));
}

function addPhotoCredit(container, photo) {
    const credit = document.createElement("a");
    credit.href = photo.creditUrl || `https://unsplash.com/photos/${photo.photoId}`;
    credit.target = "_blank";
    credit.rel = "noopener noreferrer";
    credit.textContent = `Photo by ${photo.photographer} on Unsplash`;
    container.append(credit);
}

function renderService(service) {
    document.title = `${service.name} services | Fixiconics`;
    serviceTitle.textContent = service.name;
    serviceDescription.textContent = service.description;

    const featurePhoto = service.photos[0];
    serviceFeatureImage.src = featurePhoto.src;
    serviceFeatureImage.alt = featurePhoto.alt;
    addPhotoCredit(serviceFeatureCredit, featurePhoto);

    serviceJobList.replaceChildren();
    service.jobs.forEach((job) => {
        const item = serviceText("li", "", job);
        serviceJobList.append(item);
    });

    serviceGallery.replaceChildren();
    service.photos.slice(0, maxServicePhotos).forEach((photo) => {
        const figure = document.createElement("figure");
        figure.className = "service-photo-card";
        const image = document.createElement("img");
        image.src = photo.src;
        image.alt = photo.alt;
        image.loading = "lazy";
        const caption = document.createElement("figcaption");
        caption.textContent = photo.alt;
        addPhotoCredit(caption, photo);
        figure.append(image, caption);
        serviceGallery.append(figure);
    });

    loadServiceFundis(service);
}

function continueToFundi(fundi, service) {
    let user = null;
    let token = "";
    try {
        user = JSON.parse(sessionStorage.getItem("fixiconicsUser") || "null");
        token = sessionStorage.getItem("fixiconicsToken") || "";
    } catch (error) {
        console.error("Could not read the signed-in account.", error);
    }

    if (user && user.accountType === "fundi" && token) {
        window.location.href = "fundi-dashboard.html#requests";
        return;
    }
    if (user && user.accountType === "customer" && token) {
        const dashboardUrl = new URL("customer-dashboard.html", window.location.href);
        dashboardUrl.searchParams.set("skill", fundi.skill || service.name);
        dashboardUrl.searchParams.set("fundi", fundi.id);
        window.location.href = dashboardUrl.toString();
        return;
    }

    try {
        sessionStorage.setItem("fixiconics.pendingSearch", service.name);
        sessionStorage.setItem("fixiconics.pendingFundi", fundi.id);
    } catch (error) {
        console.error("Could not save the selected fundi.", error);
    }
    window.location.href = "login.html";
}

function renderFundis(fundis, service) {
    serviceFundisList.replaceChildren();
    if (fundis.length === 0) {
        setServiceMessage("No fundis have registered for this service yet. Please check back soon.", false);
        return;
    }

    setServiceMessage(`${fundis.length} ${fundis.length === 1 ? "fundi" : "fundis"} available for ${service.name}.`, false);
    fundis.forEach((fundi) => {
        const card = document.createElement("article");
        card.className = "service-fundi-card";
        card.append(
            serviceText("span", "service-fundi-mark", "✦"),
            serviceText("h3", "", fundi.fullName),
            serviceText("p", "", fundi.skill)
        );
        const button = serviceText("button", "service-fundi-button", "View work portfolio and request");
        button.type = "button";
        button.addEventListener("click", () => continueToFundi(fundi, service));
        card.append(button);
        serviceFundisList.append(card);
    });
}

async function loadServiceFundis(service) {
    setServiceMessage("Loading registered fundis...", false);
    try {
        const response = await fetch(`/api/fundis?skill=${encodeURIComponent(service.name)}`);
        const contentType = response.headers.get("content-type") || "";
        if (!contentType.toLowerCase().includes("application/json")) {
            throw new Error("Fundi search requires the app server. Run `npm start` and open http://localhost:3000.");
        }
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || "Could not load fundi profiles.");
        }
        if (!result || !Array.isArray(result.fundis)) {
            throw new Error("The search service returned an unexpected response.");
        }
        renderFundis(result.fundis, service);
    } catch (error) {
        console.error("Could not load service fundis.", error);
        setServiceMessage(error.message || "Could not load fundis. Please try again.", true);
    }
}

const requestedCategory = new URLSearchParams(window.location.search).get("category");
const selectedService = window.FixiconicsServices.find((service) => service.slug === requestedCategory);
if (selectedService) {
    renderService(selectedService);
} else {
    serviceTitle.textContent = "Service not found";
    serviceDescription.textContent = "Choose one of the services in the Fixiconics marketplace.";
    setServiceMessage("This service link is not valid.", true);
    serviceJobList.replaceChildren();
    serviceGallery.replaceChildren();
    serviceFundisList.replaceChildren();
}
