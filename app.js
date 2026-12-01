const searchForm = document.getElementById("searchResultsForm");
const searchInput = document.getElementById("searchQuery");
const serviceResults = document.getElementById("serviceResults");
const fundiResults = document.getElementById("fundiResults");
const searchMessage = document.getElementById("searchMessage");
const fundiMessage = document.getElementById("fundiMessage");

const services = window.FixiconicsServices;

function normalizeText(value) {
    return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

function editDistance(left, right) {
    const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
    for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
        const current = [leftIndex];
        for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
            const substitutionCost = left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1;
            current[rightIndex] = Math.min(
                previous[rightIndex] + 1,
                current[rightIndex - 1] + 1,
                previous[rightIndex - 1] + substitutionCost
            );
        }
        previous.splice(0, previous.length, ...current);
    }
    return previous[right.length];
}

function findMatchingServices(query) {
    const normalizedQuery = normalizeText(query).replace(/[^a-z0-9\s]/g, " ");
    const queryTokens = normalizedQuery.split(/\s+/).filter((token) => token.length > 2);
    return services.filter((service) => {
        const keywords = [service.name, ...service.keywords].map(normalizeText);
        return keywords.some((keyword) =>
            normalizedQuery.includes(keyword) ||
            queryTokens.some((token) =>
                keyword.includes(token) ||
                (token.length >= 5 && keyword.length >= 5 && editDistance(token, keyword) <= 1)
            )
        );
    });
}

function createTextElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    return element;
}

function renderServices(matches) {
    const displayedServices = matches.length > 0 ? matches : services;
    serviceResults.replaceChildren();
    displayedServices.forEach((service) => {
        const card = document.createElement("article");
        card.className = "search-service-card";
        card.append(
            createTextElement("span", "search-service-icon", service.icon),
            createTextElement("h3", "", service.name),
            createTextElement("p", "", service.description)
        );
        const link = createTextElement("a", "search-service-link", "Explore this service");
        link.href = `service.html?category=${encodeURIComponent(service.slug)}`;
        card.append(link);
        serviceResults.append(card);
    });
    searchMessage.textContent = matches.length > 0
        ? `${matches.length} service ${matches.length === 1 ? "category" : "categories"} match your search.`
        : "No exact category match yet. Browse all available services below.";
}

function getSavedUser() {
    try {
        const savedUser = sessionStorage.getItem("fixiconicsUser");
        return savedUser ? JSON.parse(savedUser) : null;
    } catch (error) {
        console.error("Could not read the signed-in account.", error);
        return null;
    }
}

function continueFromFundiResult(fundi, query) {
    const user = getSavedUser();
    const token = sessionStorage.getItem("fixiconicsToken");
    if (user && user.accountType === "fundi" && token) {
        window.location.href = "fundi-dashboard.html#requests";
        return;
    }
    if (user && user.accountType === "customer" && token) {
        const dashboardUrl = new URL("customer-dashboard.html", window.location.href);
        dashboardUrl.searchParams.set("skill", fundi.skill || query);
        dashboardUrl.searchParams.set("fundi", fundi.id);
        window.location.href = dashboardUrl.toString();
        return;
    }
    try {
        sessionStorage.setItem("fixiconics.pendingSearch", query);
        sessionStorage.setItem("fixiconics.pendingFundi", fundi.id);
    } catch (error) {
        console.error("Could not save the pending search.", error);
    }
    window.location.href = "login.html";
}

function renderFundis(fundis, query) {
    fundiResults.replaceChildren();
    if (fundis.length === 0) {
        fundiMessage.textContent = "No registered fundis match this search yet. You can still explore the service categories above.";
        return;
    }

    const user = getSavedUser();
    fundiMessage.textContent = user && user.accountType === "fundi"
        ? "Matching professionals found. To manage customer requests, open your job requests."
        : `${fundis.length} matching ${fundis.length === 1 ? "fundi" : "fundis"} found. Choose a profile to continue.`;

    fundis.forEach((fundi) => {
        const card = document.createElement("article");
        card.className = "search-fundi-card";
        card.append(
            createTextElement("h3", "", fundi.fullName),
            createTextElement("p", "search-fundi-skill", fundi.skill)
        );
        const button = createTextElement(
            "button",
            "search-fundi-button",
            user && user.accountType === "fundi" ? "Open job requests" : "View profile and book"
        );
        button.type = "button";
        button.addEventListener("click", () => continueFromFundiResult(fundi, query));
        card.append(button);
        fundiResults.append(card);
    });
}

async function requestFundis(skill) {
    const response = await fetch(`/api/fundis?skill=${encodeURIComponent(skill)}`);
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
        throw new Error("Fixiconics's search API returned a web page instead of results. Start the app with `npm start` and open http://localhost:3000.");
    }

    const result = await response.json();
    if (!response.ok) {
        throw new Error(result.error || "Could not load fundi profiles.");
    }
    if (!result || !Array.isArray(result.fundis)) {
        throw new Error("The search service returned an unexpected response. Please try again.");
    }
    return result.fundis;
}

async function loadFundis(query, matches) {
    fundiMessage.textContent = "Searching registered fundi profiles...";
    try {
        const skills = matches.length > 0 ? matches.map((service) => service.name) : [query];
        const results = await Promise.all([...new Set(skills)].map(requestFundis));
        const fundisById = new Map();
        results.flat().forEach((fundi) => fundisById.set(fundi.id, fundi));
        renderFundis([...fundisById.values()], query);
    } catch (error) {
        console.error("Could not search fundi profiles.", error);
        fundiResults.replaceChildren();
        fundiMessage.textContent = error.message || "Could not load fundi profiles. Please try again.";
    }
}

searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = searchInput.value.trim();
    if (!query) {
        searchInput.focus();
        return;
    }
    window.location.href = `search-results.html?q=${encodeURIComponent(query)}`;
});

const searchParams = new URLSearchParams(window.location.search);
const initialQuery = (searchParams.get("q") || "").trim();
searchInput.value = initialQuery;
if (initialQuery) {
    const matchingServices = findMatchingServices(initialQuery);
    renderServices(matchingServices);
    loadFundis(initialQuery, matchingServices);
} else {
    renderServices([]);
    fundiMessage.textContent = "Search for a service or skill to see matching fundi profiles.";
}
