const serviceCards = document.querySelectorAll("#services .service-card");
const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const heroVideo = document.querySelector(".hero-video");
const heroVideoSource = heroVideo && heroVideo.querySelector("source");
const heroVideoCredit = document.querySelector(".hero-video-credit");
const heroVideos = [
    {
        src: "https://videos.pexels.com/video-files/18101989/18101989-hd_1280_720_30fps.mp4",
        poster: "https://images.pexels.com/videos/18101989/pexels-photo-18101989.jpeg?cs=tinysrgb&dpr=1&w=500",
        credit: "https://www.pexels.com/video/a-man-is-working-on-a-car-under-the-hood-18101989/",
        photographer: "utopia 36",
    },
    {
        src: "https://videos.pexels.com/video-files/6755153/6755153-hd_1280_720_25fps.mp4",
        poster: "https://images.pexels.com/videos/6755153/pexels-photo-6755153.jpeg?cs=tinysrgb&dpr=1&w=500",
        credit: "https://www.pexels.com/video/young-man-repairing-smartphone-6755153/",
        photographer: "Tima Miroshnichenko",
    },
    {
        src: "https://videos.pexels.com/video-files/7584762/7584762-hd_1280_720_25fps.mp4",
        poster: "https://images.pexels.com/videos/7584762/pexels-photo-7584762.jpeg?cs=tinysrgb&dpr=1&w=500",
        credit: "https://www.pexels.com/video/a-person-doing-plumbing-7584762/",
        photographer: "Stepan SK",
    },
];

if (heroVideo && heroVideoSource && heroVideoCredit && !prefersReducedMotion) {
    let currentHeroVideo = 0;

    heroVideo.addEventListener("ended", () => {
        currentHeroVideo = (currentHeroVideo + 1) % heroVideos.length;
        const nextVideo = heroVideos[currentHeroVideo];
        heroVideo.poster = nextVideo.poster;
        heroVideoSource.src = nextVideo.src;
        heroVideoCredit.href = nextVideo.credit;
        heroVideoCredit.textContent = `Video by ${nextVideo.photographer} on Pexels`;
        heroVideo.load();
        heroVideo.play().catch((error) => {
            console.error("Could not play the hero background video.", error);
        });
    });

    heroVideo.play().catch((error) => {
        console.error("Could not play the hero background video.", error);
    });
}

if (!prefersReducedMotion && "IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries, currentObserver) => {
        entries.forEach((entry) => {
            if (!entry.isIntersecting) return;

            const card = entry.target;
            card.classList.remove("service-card--pending");
            card.classList.add("service-card--popping");
            card.addEventListener("animationend", () => {
                card.classList.remove("service-card--popping");
            }, { once: true });
            currentObserver.unobserve(card);
        });
    }, { threshold: 0.15 });

    serviceCards.forEach((card, index) => {
        card.style.setProperty("--service-card-order", index);
        card.classList.add("service-card--pending");
        observer.observe(card);
    });
}
