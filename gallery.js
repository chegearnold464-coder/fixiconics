const stockPhotos = (window.FixiconicsServices || []).flatMap((service) =>
    service.photos.map((photo) => ({ ...photo, serviceName: service.name }))
);

function createStockPhotoCard(photo) {
    const figure = document.createElement("figure");
    figure.className = "project-gallery-card";
    const image = document.createElement("img");
    image.src = photo.src;
    image.alt = photo.alt;
    image.loading = "lazy";
    const caption = document.createElement("figcaption");
    const description = document.createElement("p");
    description.textContent = `${photo.alt} · ${photo.serviceName}`;
    caption.append(description);

    const creditUrl = photo.creditUrl || (photo.photoId ? `https://unsplash.com/photos/${photo.photoId}` : "");
    if (creditUrl) {
        const credit = document.createElement("a");
        credit.href = creditUrl;
        credit.target = "_blank";
        credit.rel = "noopener noreferrer";
        credit.textContent = `Photo by ${photo.photographer} on Unsplash`;
        caption.append(credit);
    }

    figure.append(image, caption);
    return figure;
}

function createFundiPhotoCard(photo) {
    const figure = document.createElement("figure");
    figure.className = "project-gallery-card";
    const image = document.createElement("img");
    image.src = photo.url;
    image.alt = `Work shared by ${photo.fundiName || "a Fixiconics fundi"}`;
    image.loading = "lazy";
    const caption = document.createElement("figcaption");
    const description = document.createElement("p");
    description.textContent = photo.skill
        ? `Work shared by ${photo.fundiName} · ${photo.skill}`
        : `Work shared by ${photo.fundiName || "a Fixiconics fundi"}`;
    caption.append(description);
    figure.append(image, caption);
    return figure;
}

async function loadFundiGalleryPhotos() {
    const response = await fetch("/api/gallery");
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
        throw new Error("The photo gallery requires the Fixiconics server. Start the app with `npm start` and open http://localhost:3000.");
    }
    const result = await response.json();
    if (!response.ok) {
        throw new Error(result.error || "Could not load fundi photos.");
    }
    if (!result || !Array.isArray(result.photos)) {
        throw new Error("The photo gallery returned an invalid response.");
    }
    return result.photos;
}

function setupHomeSlideshow(initialPhotos) {
    const image = document.getElementById("homeGalleryImage");
    const caption = document.getElementById("homeGalleryCaption");
    const credit = document.getElementById("homeGalleryCredit");
    const status = document.getElementById("homeGalleryStatus");
    const previous = document.querySelector(".home-gallery-previous");
    const next = document.querySelector(".home-gallery-next");
    if (!image || !caption || !credit || !status || !previous || !next) return null;

    let photos = initialPhotos;
    let currentIndex = 0;
    const showPhoto = (index) => {
        if (photos.length === 0) return;
        currentIndex = (index + photos.length) % photos.length;
        const photo = photos[currentIndex];
        image.src = photo.src || photo.url;
        image.alt = photo.alt || `Work shared by ${photo.fundiName || "a Fixiconics fundi"}`;
        caption.textContent = photo.alt || `Work shared by ${photo.fundiName || "a Fixiconics fundi"}${photo.skill ? ` · ${photo.skill}` : ""}`;
        const creditUrl = photo.url ? "" : (photo.creditUrl || (photo.photoId ? `https://unsplash.com/photos/${photo.photoId}` : ""));
        if (creditUrl) {
            credit.href = creditUrl;
            credit.textContent = `Photo by ${photo.photographer} on Unsplash`;
            credit.hidden = false;
        } else if (photo.fundiName) {
            credit.removeAttribute("href");
            credit.textContent = `Shared by ${photo.fundiName}`;
            credit.hidden = false;
        } else {
            credit.hidden = true;
        }
    };

    previous.addEventListener("click", () => showPhoto(currentIndex - 1));
    next.addEventListener("click", () => showPhoto(currentIndex + 1));
    showPhoto(0);
    status.textContent = `${photos.length} photos in the slideshow.`;

    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        window.setInterval(() => showPhoto(currentIndex + 1), 5500);
    }

    return {
        addPhotos(extraPhotos) {
            photos = [...photos, ...extraPhotos];
            status.textContent = `${photos.length} photos in the slideshow.`;
        },
        setUnavailable() {
            status.textContent = "Fundi photos are temporarily unavailable; showing service inspiration photos.";
        },
    };
}

function renderStockGallery() {
    const gallery = document.getElementById("stockGallery");
    if (!gallery) return;
    gallery.replaceChildren(...stockPhotos.map(createStockPhotoCard));
}

async function renderFundiGallery() {
    const gallery = document.getElementById("fundiGallery");
    const status = document.getElementById("fundiGalleryStatus");

    try {
        const photos = await loadFundiGalleryPhotos();
        if (gallery) gallery.replaceChildren(...photos.map(createFundiPhotoCard));
        if (status) {
            status.textContent = photos.length
                ? `${photos.length} fundi ${photos.length === 1 ? "photo" : "photos"}. Videos are not shown in the gallery.`
                : "No fundi photos have been shared yet.";
        }
        return photos;
    } catch (error) {
        console.error("Could not load fundi gallery photos.", error);
        if (status) status.textContent = error.message || "Could not load fundi photos. Please try again later.";
        return null;
    }
}

renderStockGallery();
const homeSlideshow = setupHomeSlideshow(stockPhotos);
renderFundiGallery().then((photos) => {
    if (photos) homeSlideshow?.addPhotos(photos);
    else homeSlideshow?.setUnavailable();
});
