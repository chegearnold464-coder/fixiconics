const profilePictureInput = document.getElementById("profilePictureInput");
const profilePicture = document.getElementById("profilePicture");
const headerProfilePicture = document.getElementById("headerProfilePicture");
const profileAvatarInitial = document.getElementById("profileAvatarInitial");
const headerAvatarInitial = document.getElementById("headerAvatarInitial");
const profilePictureMessage = document.getElementById("profilePictureMessage");
const removeProfilePictureButton = document.getElementById("removeProfilePicture");
let profilePictureStorageKey = "";
const maxProfilePictureSize = 2 * 1024 * 1024;
const fundiWelcome = document.getElementById("fundiWelcome");
const fundiProfileSkill = document.getElementById("fundiProfileSkill");
const welcomeWorkPhoto = document.getElementById("welcomeWorkPhoto");
const welcomeWorkPhotoCredit = document.getElementById("welcomeWorkPhotoCredit");

function getTimeGreeting(date = new Date()) {
    const hour = date.getHours();
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
}

try {
    const savedUser = sessionStorage.getItem("fixiconicsUser");
    if (savedUser) {
        const user = JSON.parse(savedUser);
        if (user.accountType === "fundi" && typeof user.id === "string" && user.id.trim()) {
            profilePictureStorageKey = `fixiconics.fundiProfilePicture.${encodeURIComponent(user.id.trim())}`;
        }
        if (typeof user.fullName === "string" && user.fullName.trim()) {
            fundiWelcome.textContent = `${getTimeGreeting()}, ${user.fullName.trim()}!`;
        }
        if (typeof user.skill === "string" && user.skill.trim()) {
            fundiProfileSkill.textContent = user.skill.trim();
            const normalizedSkill = user.skill.trim().toLowerCase();
            const matchingService = (window.FixiconicsServices || []).find((service) =>
                normalizedSkill.includes(service.name.toLowerCase()) ||
                service.keywords.some((keyword) => normalizedSkill.includes(keyword))
            );
            if (matchingService) {
                const photo = matchingService.photos[0];
                welcomeWorkPhoto.src = photo.src;
                welcomeWorkPhoto.alt = photo.alt;
                welcomeWorkPhotoCredit.href = photo.creditUrl || `https://unsplash.com/photos/${photo.photoId}`;
                welcomeWorkPhotoCredit.textContent = `${photo.photographer} on Unsplash`;
            }
        } else {
            fundiProfileSkill.textContent = "No main skill is listed on your account.";
        }
    }
} catch (error) {
    console.error("Could not load the fundi profile.", error);
}

function showProfilePicture(imageUrl) {
    profilePicture.src = imageUrl || "";
    headerProfilePicture.src = imageUrl || "";
    profilePicture.hidden = !imageUrl;
    headerProfilePicture.hidden = !imageUrl;
    profileAvatarInitial.hidden = Boolean(imageUrl);
    headerAvatarInitial.hidden = Boolean(imageUrl);
    removeProfilePictureButton.hidden = !imageUrl;
}

try {
    if (profilePictureStorageKey) {
        const savedProfilePicture = localStorage.getItem(profilePictureStorageKey);
        if (savedProfilePicture && savedProfilePicture.startsWith("data:image/")) {
            showProfilePicture(savedProfilePicture);
            profilePictureMessage.textContent = "Your profile picture loaded from this browser.";
        }
    }
} catch (error) {
    console.error("Could not load the saved fundi profile picture.", error);
    profilePictureMessage.textContent = "Saved pictures are unavailable in this browser.";
}

profilePictureInput.addEventListener("change", function () {
    const file = profilePictureInput.files[0];
    if (!file) {
        return;
    }
    if (!profilePictureStorageKey) {
        profilePictureMessage.textContent = "Sign in to a fundi account before saving a profile picture.";
        profilePictureInput.value = "";
        return;
    }

    if (!file.type.startsWith("image/")) {
        profilePictureMessage.textContent = "Choose a valid image file.";
        profilePictureInput.value = "";
        return;
    }

    if (file.size > maxProfilePictureSize) {
        profilePictureMessage.textContent = "The image must be 2 MB or smaller.";
        profilePictureInput.value = "";
        return;
    }

    const reader = new FileReader();
    reader.addEventListener("load", function () {
        if (typeof reader.result !== "string") {
            profilePictureMessage.textContent = "The selected image could not be read.";
            return;
        }

        showProfilePicture(reader.result);
        try {
            localStorage.setItem(profilePictureStorageKey, reader.result);
            profilePictureMessage.textContent = "Profile picture saved for this account in this browser.";
        } catch (error) {
            console.error("Could not save the fundi profile picture.", error);
            profilePictureMessage.textContent = "Picture selected, but could not be saved in this browser.";
        }
    });

    reader.addEventListener("error", function () {
        profilePictureMessage.textContent = "The selected image could not be read.";
        profilePictureInput.value = "";
    });
    reader.readAsDataURL(file);
});

removeProfilePictureButton.addEventListener("click", function () {
    if (!profilePictureStorageKey) {
        profilePictureMessage.textContent = "Sign in to a fundi account before removing a profile picture.";
        return;
    }

    try {
        localStorage.removeItem(profilePictureStorageKey);
        showProfilePicture("");
        profilePictureInput.value = "";
        profilePictureMessage.textContent = "Profile picture removed.";
    } catch (error) {
        console.error("Could not remove the saved fundi profile picture.", error);
        profilePictureMessage.textContent = "Could not remove the saved picture from this browser.";
    }
});
