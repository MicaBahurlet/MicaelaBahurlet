const GSAP_BASE = "https://cdn.jsdelivr.net/npm/gsap@3.14.1/dist";
const LENIS_SRC = "https://cdn.jsdelivr.net/npm/lenis@1.1.18/dist/lenis.min.js";
const DEVICON_CSS_URL =
    "https://cdn.jsdelivr.net/gh/devicons/devicon@2.17.0/devicon.min.css";

let nav = null;
let pageAbortController = null;
let heroFluidCleanup = null;
let heroFluidReady = false;
let heroFluidInitStarted = false;
let heroAnimationsReady = false;
let scrollGsapReady = false;
let scrollGsapLoading = false;
let languageSwitchInFlight = false;
let popstateBound = false;
let lenisInstance = null;
let lenisRafId = 0;
let lenisScrollTriggerUnsub = null;
let lenisToken = 0;
let lenisConditionsBound = false;
let profileManifestoSplit = null;
const scriptPromises = new Map();

function getPageSignal() {
    if (pageAbortController) pageAbortController.abort();
    pageAbortController = new AbortController();
    return pageAbortController.signal;
}

function refreshNavRef() {
    nav = document.querySelector("#nav");
    return nav;
}

function loadScript(src) {
    if (scriptPromises.has(src)) {
        return scriptPromises.get(src);
    }

    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing && existing.dataset.loaded === "true") {
        return Promise.resolve();
    }

    const promise = new Promise((resolve, reject) => {
        const script = existing || document.createElement("script");
        const onLoad = () => {
            script.dataset.loaded = "true";
            resolve();
        };
        const onError = (err) => {
            scriptPromises.delete(src);
            reject(err);
        };

        script.addEventListener("load", onLoad, { once: true });
        script.addEventListener("error", onError, { once: true });

        if (!existing) {
            script.src = src;
            script.async = true;
            document.head.appendChild(script);
        }
    });

    scriptPromises.set(src, promise);
    return promise;
}

async function loadGsapCore() {
    if (typeof window.gsap !== "undefined") return;
    await loadScript(`${GSAP_BASE}/gsap.min.js`);
}

async function loadGsapScrollPlugins() {
    await loadGsapCore();
    await Promise.all([
        loadScript(`${GSAP_BASE}/ScrollTrigger.min.js`),
        loadScript(`${GSAP_BASE}/ScrollToPlugin.min.js`),
        loadScript(`${GSAP_BASE}/SplitText.min.js`),
        loadScript(`${GSAP_BASE}/ScrambleTextPlugin.min.js`),
    ]);
}

function isTouchMobileDevice() {
    return (
        window.matchMedia("(max-width: 767px)").matches ||
        window.matchMedia("(pointer: coarse)").matches
    );
}

function shouldUseLenis() {
    return (
        window.matchMedia("(min-width: 992px)").matches &&
        window.matchMedia("(pointer: fine)").matches
    );
}

function easePower3InOut(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function throttleRaf(callback) {
    let scheduled = false;
    let cancelled = false;

    const wrapped = () => {
        if (cancelled || scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
            scheduled = false;
            if (!cancelled) callback();
        });
    };

    wrapped.cancel = () => {
        cancelled = true;
    };

    return wrapped;
}

async function loadLenis() {
    if (typeof window.Lenis !== "undefined") return;
    await loadScript(LENIS_SRC);
}

function startLenisRaf() {
    if (!lenisInstance || lenisRafId) return;

    const loop = (time) => {
        if (!lenisInstance) {
            lenisRafId = 0;
            return;
        }
        lenisInstance.raf(time);
        lenisRafId = requestAnimationFrame(loop);
    };

    lenisRafId = requestAnimationFrame(loop);
}

function connectLenisToGsap() {
    if (!lenisInstance || typeof window.ScrollTrigger === "undefined") {
        return;
    }

    if (!lenisScrollTriggerUnsub) {
        lenisScrollTriggerUnsub = lenisInstance.on("scroll", () => {
            window.ScrollTrigger.update();
        });
    }
}

function destroyLenis() {
    lenisToken += 1;

    if (lenisRafId) {
        cancelAnimationFrame(lenisRafId);
        lenisRafId = 0;
    }

    if (lenisScrollTriggerUnsub) {
        lenisScrollTriggerUnsub();
        lenisScrollTriggerUnsub = null;
    }

    const instance = lenisInstance;
    lenisInstance = null;

    if (instance) {
        window.dispatchEvent(new CustomEvent("lenis:destroy"));
        instance.destroy();
    }
}

async function initLenis() {
    if (!shouldUseLenis() || lenisInstance) return lenisInstance;

    const token = lenisToken;

    try {
        await loadLenis();
    } catch (_) {
        return null;
    }

    if (token !== lenisToken || !shouldUseLenis() || lenisInstance || typeof window.Lenis === "undefined") {
        return lenisInstance;
    }

    lenisInstance = new window.Lenis({
        smoothWheel: true,
        syncTouch: false,
        lerp: 0.08,
        wheelMultiplier: 0.9,
        touchMultiplier: 1,
        prevent: (node) => {
            if (!(node instanceof HTMLElement)) return false;
            if (node.scrollWidth <= node.clientWidth + 1) return false;
            const overflowX = window.getComputedStyle(node).overflowX;
            return overflowX === "auto" || overflowX === "scroll";
        },
    });

    startLenisRaf();
    window.dispatchEvent(new CustomEvent("lenis:ready"));

    if (typeof window.gsap !== "undefined" && typeof window.ScrollTrigger !== "undefined") {
        connectLenisToGsap();
    }

    lenisInstance.resize();
    if (document.readyState !== "complete") {
        window.addEventListener("load", () => {
            lenisInstance?.resize();
        }, { once: true });
    }
    return lenisInstance;
}

function watchLenisConditions() {
    if (lenisConditionsBound) return;
    lenisConditionsBound = true;

    const sync = () => {
        if (shouldUseLenis()) {
            initLenis();
            return;
        }
        destroyLenis();
    };

    ["(min-width: 992px)", "(pointer: fine)"].forEach((query) => {
        window.matchMedia(query).addEventListener("change", sync);
    });
}

function subscribeScroll(callback, signal) {
    const throttled = throttleRaf(callback);
    let unsubscribeLenis = null;

    const unbindLenis = () => {
        if (!unsubscribeLenis) return;
        unsubscribeLenis();
        unsubscribeLenis = null;
    };

    const bindNative = () => {
        unbindLenis();
        window.addEventListener("scroll", throttled, { passive: true });
    };

    const bindLenis = () => {
        if (!lenisInstance || unsubscribeLenis) return;
        window.removeEventListener("scroll", throttled);
        unsubscribeLenis = lenisInstance.on("scroll", throttled);
    };

    if (lenisInstance) bindLenis();
    else bindNative();

    const onReady = () => bindLenis();
    const onDestroy = () => bindNative();

    window.addEventListener("lenis:ready", onReady);
    window.addEventListener("lenis:destroy", onDestroy);

    signal?.addEventListener("abort", () => {
        throttled.cancel();
        unbindLenis();
        window.removeEventListener("scroll", throttled);
        window.removeEventListener("lenis:ready", onReady);
        window.removeEventListener("lenis:destroy", onDestroy);
    });
}

function scrollToPosition(top, { duration = 1.2, immediate = false } = {}) {
    if (immediate) {
        if (lenisInstance) {
            lenisInstance.scrollTo(top, { immediate: true, force: true });
        } else {
            window.scrollTo({ top, behavior: "auto" });
        }
        return;
    }

    if (lenisInstance) {
        lenisInstance.scrollTo(top, {
            duration,
            easing: easePower3InOut,
            onComplete: () => {
                if (typeof window.ScrollTrigger !== "undefined") {
                    window.ScrollTrigger.update();
                }
            },
        });
        return;
    }

    if (typeof window.gsap === "undefined" || typeof window.ScrollToPlugin === "undefined") {
        window.scrollTo({ top, behavior: "smooth" });
        return;
    }

    window.gsap.registerPlugin(window.ScrollToPlugin);
    window.gsap.to(window, {
        duration,
        scrollTo: { y: top, autoKill: true },
        ease: "power3.inOut",
        onComplete: () => {
            if (typeof window.ScrollTrigger !== "undefined") {
                window.ScrollTrigger.update();
            }
        },
    });
}

function scheduleIdleTask(task, timeout = 1800) {
    // requestIdleCallback puede no dispararse a tiempo en móvil con WebGL activo.
    if ("requestIdleCallback" in window && !isTouchMobileDevice()) {
        requestIdleCallback(() => task(), { timeout });
        return;
    }

    setTimeout(task, Math.min(timeout, 500));
}

function refreshScrollTriggers() {
    if (typeof window.ScrollTrigger === "undefined") return;
    window.ScrollTrigger.refresh();
    window.requestAnimationFrame(() => {
        window.ScrollTrigger.update();
    });
}

function waitForPaint() {
    return new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
}

function killScrollTriggers() {
    if (typeof window.ScrollTrigger === "undefined") return;
    window.ScrollTrigger.getAll().forEach((trigger) => trigger.kill());
}

function getScrollOffset() {
    const header = document.querySelector("header");
    return header ? header.offsetHeight + 16 : 90;
}

function resolveScrollTop(target) {
    if (!target) return 0;

    const headerOffset = getScrollOffset();
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const anchor =
        target.id === "contact"
            ? target.querySelector(".contact-kicker") || target.querySelector(".contact-hero") || target
            : target;
    const top = anchor.getBoundingClientRect().top + window.pageYOffset - headerOffset;

    return Math.min(Math.max(0, top), maxScroll);
}

function smoothScrollToTarget(target, duration = 1.2) {
    if (!target) return;
    scrollToPosition(resolveScrollTop(target), { duration });
}

function initMobileNav(signal) {
    refreshNavRef();
    const abrir = document.querySelector("#abrir");
    const cerrar = document.querySelector("#cerrar");
    const navEl = nav;

    if (abrir && navEl) {
        abrir.addEventListener("click", () => navEl.classList.add("visible"), { signal });
    }

    if (cerrar && navEl) {
        cerrar.addEventListener("click", () => navEl.classList.remove("visible"), { signal });
    }
}

function initSmoothScroll(signal) {
    const anchorLinks = document.querySelectorAll('a[href^="#"]');

    anchorLinks.forEach((link) => {
        link.addEventListener(
            "click",
            (e) => {
                const href = link.getAttribute("href");
                if (!href) return;

                e.preventDefault();

                if (href === "#") {
                    scrollToPosition(0);
                    return;
                }

                const target = document.querySelector(href);
                if (!target) return;

                smoothScrollToTarget(target);

                const navEl = refreshNavRef();
                if (link.closest(".nav-list") && navEl) {
                    navEl.classList.remove("visible");
                }
            },
            { signal }
        );
    });
}

function initDarkMode(signal) {
    const darkModeToggle = document.querySelector("#darkModeToggle");
    if (!darkModeToggle) return;

    const body = document.body;
    const darkModeIcon = darkModeToggle.querySelector("i");
    const currentMode = localStorage.getItem("darkMode");

    if (currentMode === "enabled") {
        body.classList.add("dark-mode");
        if (darkModeIcon) {
            darkModeIcon.classList.remove("bi-moon-fill");
            darkModeIcon.classList.add("bi-sun-fill");
        }
    }

    darkModeToggle.addEventListener(
        "click",
        () => {
            body.classList.toggle("dark-mode");

            if (!darkModeIcon) return;

            if (body.classList.contains("dark-mode")) {
                darkModeIcon.classList.remove("bi-moon-fill");
                darkModeIcon.classList.add("bi-sun-fill");
                localStorage.setItem("darkMode", "enabled");
            } else {
                darkModeIcon.classList.remove("bi-sun-fill");
                darkModeIcon.classList.add("bi-moon-fill");
                localStorage.setItem("darkMode", "disabled");
            }
        },
        { signal }
    );
}

async function runHeroNativeAnimations() {
    if (heroAnimationsReady) return;

    await waitForPaint();
    markHeroContentReady();
    heroAnimationsReady = true;
}

function initFloatingNavScrollSpy() {
    const navEl = document.querySelector(".floating-nav");
    if (!navEl || typeof window.gsap === "undefined" || typeof window.ScrollTrigger === "undefined") return;

    const gsap = window.gsap;
    gsap.registerPlugin(ScrollTrigger);

    const items = navEl.querySelectorAll(".floating-nav-list a");
    items.forEach((link) => {
        const id = link.getAttribute("href");
        const section = id && id.length > 1 ? document.querySelector(id) : null;
        if (!section) return;

        ScrollTrigger.create({
            trigger: section,
            start: "top center",
            end: "bottom center",
            onToggle: (self) => {
                if (self.isActive) {
                    items.forEach((l) => l.classList.remove("is-active"));
                    link.classList.add("is-active");
                }
            },
        });
    });
}

function initFloatingNav(signal) {
    const navEl = document.querySelector(".floating-nav");
    if (!navEl) return;

    const footer = document.querySelector("footer");
    const isMobileNav = () => window.matchMedia("(max-width: 767px)").matches;
    const isDesktopRail = () => window.matchMedia("(min-width: 992px)").matches;

    const minBottom = () => (isMobileNav() ? 16 : 26);
    const contentGap = () => (isMobileNav() ? 20 : 16);

    // Lock rail height to hero text stack once; keep it on scroll (incl. contact/footer).
    const lockDesktopRailHeight = () => {
        if (!isDesktopRail()) {
            navEl.style.height = "";
            navEl.style.minHeight = "";
            document.documentElement.style.removeProperty("--floating-rail-height");
            return;
        }

        const name = document.querySelector(".TextHero .hero-name");
        const desc = document.querySelector(".TextHero .hero-description");
        if (!name || !desc) return;

        const height = Math.round(
            desc.getBoundingClientRect().bottom - name.getBoundingClientRect().top
        );
        if (height < 180) return;

        const value = `${height}px`;
        document.documentElement.style.setProperty("--floating-rail-height", value);
        navEl.style.height = value;
        navEl.style.minHeight = value;
    };

    const updatePosition = () => {
        if (isDesktopRail()) {
            // Never set bottom on desktop — it fights top:50% and shrinks the rail.
            navEl.style.bottom = "";
            return;
        }

        let requiredBottom = minBottom();

        if (footer) {
            const footerTop = footer.getBoundingClientRect().top;
            if (footerTop < window.innerHeight) {
                requiredBottom = Math.max(requiredBottom, window.innerHeight - footerTop + contentGap());
            }
        }

        navEl.style.bottom = `${requiredBottom}px`;
    };

    subscribeScroll(updatePosition, signal);
    window.addEventListener("resize", () => {
        lockDesktopRailHeight();
        updatePosition();
    }, { signal });
    window.addEventListener("load", lockDesktopRailHeight, { signal });
    lockDesktopRailHeight();
    updatePosition();
}

function revertProfileManifestoSplit() {
    if (profileManifestoSplit) {
        try {
            profileManifestoSplit.revert();
        } catch (_) {}
        profileManifestoSplit = null;
    }
}

function initProfileTitleRotate(signal) {
    const section = document.querySelector("#profile-intro");
    const target = section?.querySelector(".profile-title-scramble");
    if (!section || !target) return;

    const words = (target.dataset.words || "")
        .split("|")
        .map((w) => w.trim())
        .filter(Boolean);
    if (words.length < 2) return;

    let wordIndex = 0;
    let isInView = false;
    let pluginsReady = false;
    let timerId = null;
    let activeTween = null;
    const HOLD_MS = 2400;
    const INITIAL_HOLD_MS = 1600;

    const clearScheduled = () => {
        if (timerId) {
            window.clearTimeout(timerId);
            timerId = null;
        }
        if (activeTween) {
            activeTween.kill();
            activeTween = null;
        }
    };

    const scheduleNext = (delayMs) => {
        if (!isInView || signal?.aborted) return;
        clearScheduled();
        timerId = window.setTimeout(() => {
            timerId = null;
            if (!isInView || signal?.aborted) return;

            wordIndex = (wordIndex + 1) % words.length;
            const nextWord = words[wordIndex];

            if (typeof window.gsap !== "undefined" && typeof window.ScrambleTextPlugin !== "undefined") {
                activeTween = window.gsap.to(target, {
                    duration: 0.78,
                    scrambleText: {
                        text: nextWord,
                        chars: "lowerCase",
                        revealDelay: 0.14,
                        speed: 0.45,
                    },
                    ease: "none",
                    onComplete: () => {
                        activeTween = null;
                        scheduleNext(HOLD_MS);
                    },
                });
            } else {
                target.textContent = nextWord;
                scheduleNext(HOLD_MS);
            }
        }, delayMs);
    };

    const startWithPlugins = async () => {
        if (!pluginsReady) {
            try {
                await loadGsapScrollPlugins();
                if (signal?.aborted) return;
                if (typeof window.gsap !== "undefined" && typeof window.ScrambleTextPlugin !== "undefined") {
                    window.gsap.registerPlugin(window.ScrambleTextPlugin);
                }
                pluginsReady = true;
            } catch (_) {
                pluginsReady = true;
            }
        }
        if (isInView && !signal?.aborted) {
            scheduleNext(INITIAL_HOLD_MS);
        }
    };

    const observer = new IntersectionObserver(
        (entries) => {
            const visible = entries.some((entry) => entry.isIntersecting);
            if (visible === isInView) return;
            isInView = visible;

            if (isInView) {
                startWithPlugins();
            } else {
                clearScheduled();
                target.textContent = words[wordIndex];
            }
        },
        { threshold: 0.08 }
    );

    observer.observe(section);

    signal?.addEventListener("abort", () => {
        isInView = false;
        observer.disconnect();
        clearScheduled();
    });
}

function initProfileIntroAnimations(signal) {
    revertProfileManifestoSplit();

    const section = document.querySelector("#profile-intro");
    const manifesto = section?.querySelector(".profile-manifesto-text");
    if (!section || !manifesto) return;

    if (typeof window.gsap === "undefined" || typeof window.ScrollTrigger === "undefined") {
        return;
    }

    const gsap = window.gsap;
    const ScrollTrigger = window.ScrollTrigger;
    const SplitText = window.SplitText;
    gsap.registerPlugin(ScrollTrigger);

    const pillars = [...section.querySelectorAll(".profile-pillars li")];
    if (pillars.length) {
        gsap.from(pillars, {
            y: 16,
            opacity: 0,
            duration: 0.65,
            stagger: 0.08,
            ease: "power3.out",
            scrollTrigger: {
                trigger: section.querySelector(".profile-intro-body") || section,
                start: "top 84%",
                once: true,
            },
        });
    }

    if (typeof SplitText === "undefined") return;
    gsap.registerPlugin(SplitText);

    if (!manifesto.dataset.originalHtml) {
        manifesto.dataset.originalHtml = manifesto.innerHTML;
    }
    const originalHtml = manifesto.dataset.originalHtml;
    const desktopMq = window.matchMedia("(min-width: 992px)");

    const fontsReady =
        document.fonts && typeof document.fonts.ready?.then === "function"
            ? document.fonts.ready.catch(() => {})
            : Promise.resolve();

    let cancelled = false;
    const buildSplit = () => {
        if (cancelled || signal?.aborted || !document.body.contains(manifesto)) return;

        revertProfileManifestoSplit();
        manifesto.innerHTML = desktopMq.matches
            ? originalHtml
            : originalHtml.replace(/<br\s+class="profile-br-desktop"\s*\/?>/gi, " ");

        profileManifestoSplit = SplitText.create(manifesto, {
            type: "words,lines",
            linesClass: "profile-split-line",
            mask: "lines",
            autoSplit: true,
            onSplit(self) {
                return gsap.from(self.lines, {
                    duration: 0.65,
                    yPercent: 100,
                    opacity: 0,
                    stagger: 0.1,
                    ease: "expo.out",
                    scrollTrigger: {
                        trigger: manifesto,
                        start: "top 85%",
                        toggleActions: "play none none reset",
                    },
                });
            },
        });
    };

    signal?.addEventListener("abort", () => {
        cancelled = true;
        revertProfileManifestoSplit();
        if (document.body.contains(manifesto) && originalHtml) {
            manifesto.innerHTML = originalHtml;
        }
    });

    fontsReady.then(() => {
        buildSplit();
        desktopMq.addEventListener?.("change", buildSplit, { signal });
    });
}

function initHeaderScroll(signal) {
    const header = document.querySelector("header");
    const hero = document.querySelector("#home.hero-modern");
    if (!header || !hero) return;

    const update = () => {
        const pastHero = hero.getBoundingClientRect().bottom <= header.offsetHeight + 8;
        header.classList.toggle("header--solid", pastHero);
    };

    subscribeScroll(update, signal);
    window.addEventListener("resize", update, { signal });
    update();
}

function initCarouselControls(signal) {
    const carousel = document.getElementById("carouselExample");
    if (!carousel) return;

    const items = [...carousel.querySelectorAll(".carousel-item")];
    const prevBtn = carousel.querySelector(".carousel-control-prev");
    const nextBtn = carousel.querySelector(".carousel-control-next");

    if (items.length < 2) {
        if (prevBtn) prevBtn.style.display = "none";
        if (nextBtn) nextBtn.style.display = "none";
        return;
    }

    // Precarga para evitar flash en blanco al cambiar de slide.
    items.forEach((item) => {
        const img = item.querySelector("img");
        if (!img) return;
        img.loading = "eager";
        img.decoding = "async";
        if (img.complete) return;
        const preload = new Image();
        preload.src = img.currentSrc || img.src;
    });

    let currentIndex = items.findIndex((item) => item.classList.contains("active"));
    if (currentIndex < 0) currentIndex = 0;
    let isAnimating = false;

    const showSlide = (index) => {
        if (index === currentIndex && items[index]?.classList.contains("active")) {
            if (prevBtn) prevBtn.hidden = index <= 0;
            if (nextBtn) nextBtn.hidden = index >= items.length - 1;
            return;
        }

        items.forEach((item, i) => {
            item.classList.toggle("active", i === index);
        });

        if (prevBtn) prevBtn.hidden = index <= 0;
        if (nextBtn) nextBtn.hidden = index >= items.length - 1;
        currentIndex = index;
    };

    prevBtn?.addEventListener(
        "click",
        () => {
            if (isAnimating || currentIndex <= 0) return;
            isAnimating = true;
            showSlide(currentIndex - 1);
            window.setTimeout(() => {
                isAnimating = false;
            }, 280);
        },
        { signal }
    );

    nextBtn?.addEventListener(
        "click",
        () => {
            if (isAnimating || currentIndex >= items.length - 1) return;
            isAnimating = true;
            showSlide(currentIndex + 1);
            window.setTimeout(() => {
                isAnimating = false;
            }, 280);
        },
        { signal }
    );

    showSlide(currentIndex);
}

function initCertificateModal(signal) {
    const modal = document.getElementById("imageModal");
    const modalImg = document.getElementById("imgModal");
    const closeBtn = modal.querySelector(".close");
    if (!modal || !modalImg) return;

    const openModal = (src, alt) => {
        modalImg.removeAttribute("width");
        modalImg.removeAttribute("height");
        modalImg.style.width = "";
        modalImg.style.height = "";
        modalImg.alt = alt || "";
        modalImg.src = src;
        modal.classList.add("is-open");
        modal.style.display = "flex";
        modal.setAttribute("aria-hidden", "false");
        document.body.style.overflow = "hidden";
        closeBtn?.focus();
    };

    const closeModal = () => {
        modal.classList.remove("is-open");
        modal.style.display = "none";
        modal.setAttribute("aria-hidden", "true");
        modalImg.removeAttribute("src");
        modalImg.alt = "";
        document.body.style.overflow = "";
    };

    document.querySelectorAll(".certificado-img").forEach((img) => {
        img.addEventListener(
            "click",
            () => {
                openModal(img.currentSrc || img.src, img.alt);
            },
            { signal }
        );
    });

    if (closeBtn) {
        closeBtn.addEventListener("click", closeModal, { signal });
    }

    modal.addEventListener(
        "click",
        (event) => {
            if (event.target === modal) closeModal();
        },
        { signal }
    );

    document.addEventListener(
        "keydown",
        (event) => {
            if (event.key === "Escape" && modal.classList.contains("is-open")) {
                closeModal();
            }
        },
        { signal }
    );
}

function initFormacionLoadMore(signal) {
    const cards = [...document.querySelectorAll("#FormacionAcademica .formacion-card")];
    const btn = document.getElementById("btnCargarMasFormacion");
    if (!btn || !cards.length) return;

    const pageSize = 3;
    let visibleCount = pageSize;

    const updateFormacionCards = () => {
        cards.forEach((card, index) => {
            card.classList.toggle("is-formacion-hidden", index >= visibleCount);
        });
        btn.hidden = visibleCount >= cards.length;
    };

    btn.addEventListener(
        "click",
        () => {
            visibleCount = Math.min(cards.length, visibleCount + pageSize);
            updateFormacionCards();
            refreshScrollTriggers();
        },
        { signal }
    );

    updateFormacionCards();
}

function initFormacionTranscript(signal) {
    const card = document.querySelector("#FormacionAcademica .formacion-card--transcript");
    const panel = card?.querySelector(".formacion-transcript");
    if (!card || !panel) return;

    const desktopQuery = window.matchMedia("(min-width: 992px) and (hover: hover)");
    const header = document.querySelector("header");
    const VIEWPORT_GAP = 16;
    let openTimer = 0;
    let closeTimer = 0;
    let positionFrame = 0;

    const placePanel = () => {
        positionFrame = 0;
        if (!card.classList.contains("is-transcript-open")) return;

        const headerBottom = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
        const minTop = headerBottom + VIEWPORT_GAP;
        const maxBottom = window.innerHeight - VIEWPORT_GAP;
        const available = Math.max(160, maxBottom - minTop);

        panel.style.maxHeight = `${available}px`;
        const panelHeight = Math.min(panel.scrollHeight, available);
        const cardTop = card.getBoundingClientRect().top;
        const preferredTop = cardTop - 8;
        const top = Math.min(Math.max(preferredTop, minTop), maxBottom - panelHeight);
        panel.style.top = `${Math.round(top - cardTop)}px`;
    };

    const schedulePlace = () => {
        if (!positionFrame) positionFrame = requestAnimationFrame(placePanel);
    };

    const setOpen = (open) => {
        clearTimeout(openTimer);
        clearTimeout(closeTimer);
        if (open) {
            card.classList.add("is-transcript-open");
            placePanel();
        } else {
            card.classList.remove("is-transcript-open");
        }
        card.setAttribute("aria-expanded", String(open));
    };

    window.addEventListener("scroll", schedulePlace, { passive: true, signal });
    window.addEventListener("resize", schedulePlace, { signal });

    const syncAccess = () => {
        if (desktopQuery.matches) {
            card.setAttribute("tabindex", "0");
            card.setAttribute("aria-controls", panel.id);
            card.setAttribute("aria-expanded", String(card.classList.contains("is-transcript-open")));
        } else {
            setOpen(false);
            card.removeAttribute("tabindex");
            card.removeAttribute("aria-controls");
            card.removeAttribute("aria-expanded");
        }
    };

    card.addEventListener(
        "pointerenter",
        () => {
            if (!desktopQuery.matches) return;
            clearTimeout(closeTimer);
            openTimer = window.setTimeout(() => setOpen(true), 120);
        },
        { signal }
    );

    card.addEventListener(
        "pointerleave",
        () => {
            clearTimeout(openTimer);
            if (card.contains(document.activeElement)) return;
            closeTimer = window.setTimeout(() => setOpen(false), 180);
        },
        { signal }
    );

    card.addEventListener(
        "focusin",
        () => {
            if (desktopQuery.matches) setOpen(true);
        },
        { signal }
    );

    card.addEventListener(
        "focusout",
        (event) => {
            if (!card.contains(event.relatedTarget) && !card.matches(":hover")) setOpen(false);
        },
        { signal }
    );

    card.addEventListener(
        "keydown",
        (event) => {
            if (event.key !== "Escape" || !card.classList.contains("is-transcript-open")) return;
            event.stopPropagation();
            setOpen(false);
        },
        { signal }
    );

    desktopQuery.addEventListener("change", syncAccess, { signal });
    signal?.addEventListener("abort", () => {
        clearTimeout(openTimer);
        clearTimeout(closeTimer);
        cancelAnimationFrame(positionFrame);
    });

    syncAccess();
}

function initCertificatesLoadMore(signal) {
    const gallery = document.querySelector("#Certificates .certificates-gallery");
    const btn = document.getElementById("btnCargarMasCertificados");
    if (!gallery || !btn) return;

    const items = [...gallery.querySelectorAll(".certificate-item")];
    items.forEach((item, index) => {
        if (!item.dataset.certOrder) item.dataset.certOrder = String(index);
    });

    const desktopQuery = window.matchMedia("(min-width: 992px)");
    let rowsShown = 1;
    let wasDesktop = desktopQuery.matches;

    const orderedItems = (newestFirst) => {
        const sorted = [...items].sort((a, b) => {
            const diff = Number(a.dataset.certOrder) - Number(b.dataset.certOrder);
            return newestFirst ? -diff : diff;
        });
        sorted.forEach((item) => gallery.appendChild(item));
        return sorted;
    };

    const columnCount = () => {
        const tracks = getComputedStyle(gallery).gridTemplateColumns.split(" ").filter(Boolean);
        return Math.max(tracks.length, 1);
    };

    const updateCertificates = () => {
        if (!desktopQuery.matches) {
            orderedItems(false);
            items.forEach((item) => item.classList.remove("is-cert-hidden"));
            btn.hidden = true;
            return;
        }

        // Keep DOM order so first items in HTML appear on the first row
        const ordered = orderedItems(false);
        const visibleCount = columnCount() * rowsShown;
        ordered.forEach((item, index) => {
            item.classList.toggle("is-cert-hidden", index >= visibleCount);
        });
        btn.hidden = visibleCount >= ordered.length;
    };

    btn.addEventListener(
        "click",
        () => {
            rowsShown += 1;
            updateCertificates();
            refreshScrollTriggers();
        },
        { signal }
    );

    desktopQuery.addEventListener(
        "change",
        () => {
            rowsShown = 1;
            wasDesktop = desktopQuery.matches;
            updateCertificates();
            refreshScrollTriggers();
        },
        { signal }
    );

    window.addEventListener(
        "resize",
        () => {
            const isDesktop = desktopQuery.matches;
            if (isDesktop && !wasDesktop) rowsShown = 1;
            wasDesktop = isDesktop;
            updateCertificates();
        },
        { signal }
    );

    updateCertificates();
}

function initProjectReadMore(signal) {
    const cards = [...document.querySelectorAll("#projects .LogosProyectos")];
    if (!cards.length) return;

    const desktopQuery = window.matchMedia("(min-width: 992px)");
    const english = document.documentElement.lang.toLowerCase().startsWith("en");
    const openLabel = english ? "Close" : "Cerrar";
    const closedLabel = english ? "Read more" : "Leer más";

    const setOpen = (card, open) => {
        card.classList.toggle("is-open", open);
        const button = card.querySelector(".project-read-more");
        const panel = card.querySelector(".DescriptionProyectos");
        if (button) {
            button.setAttribute("aria-expanded", String(open));
            const label = button.querySelector("span");
            if (label) setRollLabel(label, open ? openLabel : closedLabel);
            const icon = button.querySelector("i");
            if (icon) icon.className = open ? "bi bi-chevron-down" : "bi bi-chevron-up";
        }
        if (panel) panel.setAttribute("aria-hidden", desktopQuery.matches && !open ? "true" : "false");
    };

    const closeAll = () => {
        cards.forEach((card) => setOpen(card, false));
    };

    cards.forEach((card) => {
        const button = card.querySelector(".project-read-more");
        button?.addEventListener(
            "click",
            (event) => {
                event.preventDefault();
                if (!desktopQuery.matches) return;
                const shouldOpen = !card.classList.contains("is-open");
                closeAll();
                if (shouldOpen) setOpen(card, true);
            },
            { signal }
        );
    });

    document.addEventListener(
        "keydown",
        (event) => {
            if (event.key === "Escape") closeAll();
        },
        { signal }
    );

    document.querySelector("#projects .projects-pager")?.addEventListener("click", closeAll, { signal });
    desktopQuery.addEventListener("change", closeAll, { signal });
    closeAll();
}

function initProjectsLoadMore(signal) {
    const proyectos = [...document.querySelectorAll("#projects .LogosProyectos")];
    const pager = document.querySelector("#projects .projects-pager");
    if (!pager || !proyectos.length) return;

    const pageSize = 6;
    const status = pager.querySelector(".projects-pager-status");
    const prev = pager.querySelector('[data-dir="prev"]');
    const next = pager.querySelector('[data-dir="next"]');
    let page = 0;

    const pageCount = () => Math.max(1, Math.ceil(proyectos.length / pageSize));

    const render = () => {
        if (window.innerWidth <= 991) {
            proyectos.forEach((proy) => {
                proy.style.display = "block";
            });
            return;
        }

        const total = pageCount();
        page = Math.min(page, total - 1);
        const start = page * pageSize;
        const end = start + pageSize;
        proyectos.forEach((proy, idx) => {
            proy.style.display = idx >= start && idx < end ? "flex" : "none";
        });
        if (status) status.textContent = `${page + 1} / ${total}`;
        if (prev) prev.disabled = page === 0;
        if (next) next.disabled = page >= total - 1;
    };

    prev?.addEventListener("click", () => {
        page = Math.max(0, page - 1);
        render();
    }, { signal });
    next?.addEventListener("click", () => {
        page = Math.min(pageCount() - 1, page + 1);
        render();
    }, { signal });

    render();
    window.addEventListener("resize", () => {
        page = 0;
        render();
    }, { signal });
}

function initAboutMeCursor(signal) {
    const section = document.querySelector("#about.aboutme-section");
    if (!section) return;

    const cursor = section.querySelector(".aboutme-cursor");
    if (!cursor) return;

    const desktopMq = window.matchMedia("(hover: hover) and (pointer: fine)");

    let active = false;
    let rafId = null;
    let targetX = 0;
    let targetY = 0;
    let currentX = 0;
    let currentY = 0;

    const setVisible = (visible) => {
        active = visible;
        section.classList.toggle("is-cursor-active", visible);
        cursor.classList.toggle("is-visible", visible);
        if (!visible && rafId) {
            cancelAnimationFrame(rafId);
            rafId = null;
        }
    };

    const render = () => {
        const ease = 0.22;
        currentX += (targetX - currentX) * ease;
        currentY += (targetY - currentY) * ease;
        cursor.style.transform = `translate3d(${currentX}px, ${currentY}px, 0)`;

        if (
            active &&
            (Math.abs(targetX - currentX) > 0.1 || Math.abs(targetY - currentY) > 0.1)
        ) {
            rafId = requestAnimationFrame(render);
        } else {
            rafId = null;
            if (active) {
                cursor.style.transform = `translate3d(${targetX}px, ${targetY}px, 0)`;
            }
        }
    };

    const onMove = (event) => {
        if (!desktopMq.matches) return;

        const rect = section.getBoundingClientRect();
        targetX = event.clientX - rect.left;
        targetY = event.clientY - rect.top;

        if (!active) {
            currentX = targetX;
            currentY = targetY;
            setVisible(true);
            cursor.style.transform = `translate3d(${currentX}px, ${currentY}px, 0)`;
        }

        if (!rafId) {
            rafId = requestAnimationFrame(render);
        }
    };

    const onLeave = () => {
        setVisible(false);
    };

    const onMqChange = () => {
        if (!desktopMq.matches) setVisible(false);
    };

    section.addEventListener("mousemove", onMove, { passive: true, signal });
    section.addEventListener("mouseleave", onLeave, { passive: true, signal });
    desktopMq.addEventListener("change", onMqChange, { signal });
}

function initAboutMeAnimations() {
    const aboutSection = document.querySelector(".aboutme-section");
    if (!aboutSection || typeof window.gsap === "undefined") return;

    const gsap = window.gsap;
    const kicker = aboutSection.querySelector(".aboutme-kicker");
    const heading = aboutSection.querySelector(".aboutme-heading");
    const paragraphs = [...aboutSection.querySelectorAll(".aboutme-text p")];
    const underlines = aboutSection.querySelectorAll(".aboutme-em--underline");

    if (typeof window.ScrollTrigger !== "undefined") {
        gsap.registerPlugin(ScrollTrigger);
    }

    const applyHighlights = () => {
        underlines.forEach((span, i) => {
            gsap.delayedCall(0.08 + i * 0.09, () => span.classList.add("is-revealed"));
        });
    };

    const tl = gsap.timeline({
        scrollTrigger: {
            trigger: aboutSection,
            start: "top 72%",
            once: true,
        },
        defaults: { ease: "power3.out" },
    });

    if (kicker) {
        tl.from(kicker, { autoAlpha: 0, y: 10, duration: 0.45 }, 0);
    }

    if (heading) {
        tl.from(heading, { yPercent: 110, duration: 0.8, ease: "power3.out" }, 0.1);
    }

    paragraphs.forEach((p, i) => {
        tl.from(
            p,
            {
                autoAlpha: 0,
                y: 18,
                duration: 0.65,
                ease: "power2.out",
            },
            0.35 + i * 0.14
        );
    });

    tl.call(applyHighlights, null, 0.35 + paragraphs.length * 0.14 + 0.15);
}

function initSkillsAccordion(signal) {
    const items = [...document.querySelectorAll(".skills-accordion-item")];
    if (!items.length) return;

    const setItemState = (item, active) => {
        const trigger = item.querySelector(".skills-accordion-trigger");
        const panel = item.querySelector(".skills-accordion-panel");
        item.classList.toggle("is-active", active);
        if (trigger) trigger.setAttribute("aria-expanded", active ? "true" : "false");
        if (panel) panel.setAttribute("aria-hidden", active ? "false" : "true");
    };

    const closeAll = () => {
        items.forEach((item) => setItemState(item, false));
    };

    items.forEach((item) => {
        const trigger = item.querySelector(".skills-accordion-trigger");
        if (!trigger) return;

        trigger.addEventListener(
            "click",
            () => {
                const willOpen = !item.classList.contains("is-active");
                closeAll();
                if (willOpen) setItemState(item, true);
            },
            { signal }
        );
    });

    document.addEventListener(
        "keydown",
        (event) => {
            if (event.key === "Escape") closeAll();
        },
        { signal }
    );

    setItemState(items[0], true);
}

let experienceMedia = null;

function clearExperienceActiveState() {
    document.querySelectorAll("#timeline .timeline-item.is-active").forEach((item) => {
        item.classList.remove("is-active");
    });
}

function splitGraphemes(text) {
    if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
        const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
        return Array.from(segmenter.segment(text), (s) => s.segment);
    }
    return Array.from(text);
}

function applyTextRoll(el, explicitText) {
    if (!el) return;
    const raw = explicitText !== undefined ? explicitText : el.textContent;
    const text = String(raw || "").replace(/\s+/g, " ").trim();
    if (!text) return;

    if (!el.classList.contains("text-roll-host")) {
        if (el.querySelector("i") && el.children.length === 1) {
            el.dataset.rollItalic = "true";
        }
        el.dataset.rollOriginal = text;
    }

    if (!el.getAttribute("aria-label") || el.dataset.rollAutoLabel === "true") {
        el.setAttribute("aria-label", text);
        el.dataset.rollAutoLabel = "true";
    }
    if (el.parentElement && el.parentElement.tagName === "A") {
        const anchor = el.parentElement;
        if (!anchor.getAttribute("aria-label") || anchor.dataset.rollAutoLabel === "true") {
            anchor.setAttribute("aria-label", text);
            anchor.dataset.rollAutoLabel = "true";
        }
    }

    const chars = splitGraphemes(text);
    const total = chars.length;

    const wrap = document.createElement("span");
    wrap.className = "text-roll" + (el.dataset.rollItalic === "true" ? " text-roll--italic" : "");
    wrap.setAttribute("aria-hidden", "true");

    const buildLayer = (modifier) => {
        const layer = document.createElement("span");
        layer.className = `text-roll-layer text-roll-layer--${modifier}`;
        chars.forEach((ch, idx) => {
            const span = document.createElement("span");
            span.className = "text-roll-char";
            span.style.setProperty("--char-i", String(idx));
            span.style.setProperty("--char-rev", String(Math.max(0, total - 1 - idx)));
            span.textContent = ch === " " ? "\u00A0" : ch;
            layer.appendChild(span);
        });
        return layer;
    };

    wrap.appendChild(buildLayer("top"));
    wrap.appendChild(buildLayer("bottom"));

    el.textContent = "";
    el.appendChild(wrap);
    el.classList.add("text-roll-host");
}

function setRollLabel(el, text) {
    if (!el) return;
    if (el.classList.contains("text-roll-host")) {
        applyTextRoll(el, text);
    } else {
        el.textContent = text;
        if (el.dataset.rollAutoLabel === "true") el.setAttribute("aria-label", text);
    }
}

function initTextRollHover(signal) {
    const pointerQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
    if (!pointerQuery.matches) return;

    const selector = [
        "header .nav-list li a",
        "header .lenguage a",
        "#projects .VisitarSitioBtn",
        ".MoreFormacionBtn",
        ".MoreProjectsBtn",
        "#contact .contact-pill",
        "#contact .contact-copy",
        "#community .community-action", // Keep these controls text-only; applyTextRoll replaces their children.
        "#projects .project-read-more span"
    ].join(", ");

    const targets = [...document.querySelectorAll(selector)];
    targets.forEach((el) => applyTextRoll(el));

    signal?.addEventListener("abort", () => {
        targets.forEach((el) => {
            if (!el.classList.contains("text-roll-host")) return;
            const orig = el.dataset.rollOriginal;
            if (orig) el.textContent = orig;
            el.classList.remove("text-roll-host");
        });
    });
}

function initLiquidTitles(signal) {
    const titles = [...document.querySelectorAll("#home .hero-name, #contact .contact-title")];
    if (!titles.length) return;

    const desktopQuery = window.matchMedia("(min-width: 992px) and (hover: hover) and (pointer: fine)");

    const PAD = 32;
    const BLEED = 16;
    const FX = {
        strength: 44,
        radius: 38,
        trail: 0.74,
        ripple: 0.78,
        flow: 0.88,
        refraction: 0.54,
        motion: 0.82,
        response: 7.5,
        fadeOut: 1.45,
        drift: 0.34
    };

    const VERT_SRC = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
    vUv = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

    const FRAG_SRC = `
precision highp float;

uniform sampler2D uTexture;
uniform vec2 uResolution;
uniform vec4 uImageRect;
uniform vec2 uMouse;
uniform vec2 uVelocity;
uniform vec2 uDirection;
uniform float uMotion;
uniform float uActivity;
uniform float uHover;
uniform float uTime;
uniform float uStrength;
uniform float uRadius;
uniform float uTrail;
uniform float uRipple;
uniform float uFlow;
uniform float uRefraction;
uniform float uVelocityAmount;
uniform float uDrift;

varying vec2 vUv;

vec4 sampleCanvas(vec2 canvasUv) {
    vec2 uv = (canvasUv - uImageRect.xy) / max(uImageRect.zw, vec2(0.00001));
    float inside =
        step(0.0, uv.x) * step(uv.x, 1.0) *
        step(0.0, uv.y) * step(uv.y, 1.0);
    if (inside < 0.5) return vec4(0.0);
    return texture2D(uTexture, uv);
}

float bell(float x) {
    x = clamp(x, 0.0, 1.0);
    return x * x * (3.0 - 2.0 * x);
}

float smoother01(float x) {
    x = clamp(x, 0.0, 1.0);
    return x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
}

vec2 safeNormalize(vec2 v) {
    float len = max(length(v), 0.00001);
    return v / len;
}

void main() {
    vec2 p = vUv;
    float aspect = uResolution.x / max(uResolution.y, 1.0);
    vec2 pIso = vec2(p.x * aspect, p.y);
    vec2 mouseIso = vec2(uMouse.x * aspect, uMouse.y);

    float hover = smoother01(uHover);
    float motion = smoother01(uMotion) * hover;
    float activity = smoother01(clamp(uActivity, 0.0, 1.0)) * hover;

    vec2 dir = safeNormalize(uDirection + vec2(0.000001, 0.0));
    vec2 normal = vec2(-dir.y, dir.x);

    vec2 rel = pIso - mouseIso;
    float along = dot(rel, dir);
    float across = dot(rel, normal);
    float radius = max(uRadius, 0.01);
    float amp = uStrength / max(uResolution.y, 1.0);

    float trailLength = radius * mix(0.7, 3.0, clamp(uTrail, 0.0, 1.5) / 1.5);
    float crossFalloff = exp(-pow(abs(across) / max(radius * 0.65, 0.001), 2.1));
    float behind = exp(-pow(max(-along, 0.0) / max(trailLength, 0.001), 1.35));
    float ahead = exp(-pow(max(along, 0.0) / max(radius * 0.82, 0.001), 2.0));

    float dist = length(rel);
    float contact = bell(1.0 - smoothstep(radius * 0.10, radius, dist));

    float wake = crossFalloff * mix(ahead * 0.24, behind, step(along, 0.0));
    float field = max(contact * 0.72, wake * (0.34 + 0.66 * motion)) * activity;

    float speed = length(uVelocity);
    float velocityWeight = (0.25 + 0.75 * motion) * clamp(uVelocityAmount, 0.0, 1.6);
    vec2 drag = -dir * amp * uFlow * field * (0.15 + 0.50 * velocityWeight + 0.16 * speed);

    vec2 radial = safeNormalize(rel);
    float centerFade = smoothstep(radius * 0.14, radius * 0.30, dist);
    vec2 lens = -radial * amp * uRefraction * contact * centerFade * (0.10 + 0.08 * motion) * activity;

    float tail = clamp(max(-along, 0.0) / max(trailLength, 0.001), 0.0, 1.0);
    float rippleEnvelope = wake * exp(-tail * 1.05) * (0.40 + 0.68 * motion) * activity;
    float ripplePhase = tail * 12.4 - uTime * (2.35 + uDrift * 1.1) + across * 3.1;
    float ripples = sin(ripplePhase) * 0.5 + sin(ripplePhase * 0.55 + 0.9) * 0.5;
    vec2 rippleOffset = normal * ripples * amp * uRipple * rippleEnvelope * 0.24;

    vec2 warpedIso = pIso + drag + lens + rippleOffset;
    vec2 warpedUv = vec2(warpedIso.x / aspect, warpedIso.y);

    vec4 color = sampleCanvas(warpedUv);
    if (color.a < 0.001) {
        color = vec4(0.0);
    }

    gl_FragColor = color;
}
`;

    const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
    const teardowns = [];

    const mountTitle = (title) => {
        const isHeroTitle = title.classList.contains("hero-name");

        const canvas = document.createElement("canvas");
        canvas.className = "liquid-title-canvas";
        canvas.setAttribute("aria-hidden", "true");
        title.appendChild(canvas);

        const gl = canvas.getContext("webgl", {
            alpha: true,
            antialias: true,
            premultipliedAlpha: true,
            preserveDrawingBuffer: false,
            powerPreference: "high-performance"
        });

        if (!gl) {
            canvas.remove();
            return null;
        }

        const compile = (type, src) => {
            const shader = gl.createShader(type);
            if (!shader) return null;
            gl.shaderSource(shader, src);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                gl.deleteShader(shader);
                return null;
            }
            return shader;
        };

        const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
        const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
        const program = vs && fs ? gl.createProgram() : null;
        if (!program) {
            if (vs) gl.deleteShader(vs);
            if (fs) gl.deleteShader(fs);
            canvas.remove();
            return null;
        }

        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            gl.deleteProgram(program);
            canvas.remove();
            return null;
        }

        gl.useProgram(program);
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const posLoc = gl.getAttribLocation(program, "aPosition");
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

        const texture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
        gl.uniform1i(gl.getUniformLocation(program, "uTexture"), 0);

        const U = {
            resolution: gl.getUniformLocation(program, "uResolution"),
            imageRect: gl.getUniformLocation(program, "uImageRect"),
            mouse: gl.getUniformLocation(program, "uMouse"),
            velocity: gl.getUniformLocation(program, "uVelocity"),
            direction: gl.getUniformLocation(program, "uDirection"),
            motion: gl.getUniformLocation(program, "uMotion"),
            activity: gl.getUniformLocation(program, "uActivity"),
            hover: gl.getUniformLocation(program, "uHover"),
            time: gl.getUniformLocation(program, "uTime"),
            strength: gl.getUniformLocation(program, "uStrength"),
            radius: gl.getUniformLocation(program, "uRadius"),
            trail: gl.getUniformLocation(program, "uTrail"),
            ripple: gl.getUniformLocation(program, "uRipple"),
            flow: gl.getUniformLocation(program, "uFlow"),
            refraction: gl.getUniformLocation(program, "uRefraction"),
            velocityAmount: gl.getUniformLocation(program, "uVelocityAmount"),
            drift: gl.getUniformLocation(program, "uDrift")
        };

        let destroyed = false;
        let inView = true;
        let texReady = false;
        let rafId = 0;
        let lastTime = performance.now();
        let titleW = 1;
        let titleH = 1;
        let canvasCssW = 1;
        let canvasCssH = 1;
        let imageRect = { x: 0, y: 0, w: 1, h: 1 };

        const targetMouse = [0.5, 0.5];
        const smoothMouse = [0.5, 0.5];
        const velocity = [0, 0];
        const direction = [1, 0];
        let hasDirection = false;
        let motionVal = 0;
        let activityVal = 0;
        let fadeStart = 0;
        let fadeInitial = 0;
        let lastMoveTime = 0;
        let hoverTarget = 0;
        let hoverVal = 0;

        const resizeCanvas = () => {
            const rect = canvas.getBoundingClientRect();
            canvasCssW = Math.max(1, rect.width);
            canvasCssH = Math.max(1, rect.height);
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const pw = Math.max(1, Math.round(canvasCssW * dpr));
            const ph = Math.max(1, Math.round(canvasCssH * dpr));
            if (canvas.width !== pw || canvas.height !== ph) {
                canvas.width = pw;
                canvas.height = ph;
            }
            gl.viewport(0, 0, canvas.width, canvas.height);
        };

        const rasterizeTitle = () => {
            if (destroyed) return;
            // Ensure lines have no active entrance transform before measuring rects
            const wasReady = title.classList.contains("is-liquid-ready");
            if (!wasReady) {
                title.classList.add("is-liquid-ready");
                void title.offsetHeight;
            }

            const bounds = title.getBoundingClientRect();
            if (bounds.width < 10 || bounds.height < 10) {
                if (!wasReady) title.classList.remove("is-liquid-ready");
                return;
            }

            titleW = bounds.width;
            titleH = bounds.height;
            resizeCanvas();

            const texCssW = titleW + BLEED * 2;
            const texCssH = titleH + BLEED * 2;
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const off = document.createElement("canvas");
            off.width = Math.max(1, Math.ceil(texCssW * dpr));
            off.height = Math.max(1, Math.ceil(texCssH * dpr));
            const ctx = off.getContext("2d");
            if (!ctx) {
                if (!wasReady) title.classList.remove("is-liquid-ready");
                return;
            }

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.textBaseline = "alphabetic";
            ctx.textAlign = "left";

            const rad = ((125 - 90) * Math.PI) / 180;
            const vx = Math.cos(rad);
            const vy = Math.sin(rad);

            const paintNode = (node) => {
                if (node.nodeType === Node.TEXT_NODE) {
                    const text = (node.textContent || "").replace(/\s+/g, " ");
                    if (!text.trim()) return;
                    const parent = node.parentElement;
                    if (!parent) return;

                    const range = document.createRange();
                    range.selectNodeContents(node);
                    const textRect = range.getBoundingClientRect();
                    range.detach?.();
                    if (!textRect.width || !textRect.height) return;

                    const style = getComputedStyle(parent);
                    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
                    if ("letterSpacing" in ctx) {
                        ctx.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
                    }

                    const transparent =
                        style.color === "rgba(0, 0, 0, 0)" ||
                        style.webkitTextFillColor === "rgba(0, 0, 0, 0)";
                    if (transparent && style.backgroundImage.includes("gradient")) {
                        const parentRect = parent.getBoundingClientRect();
                        const lx = parentRect.left - bounds.left + BLEED;
                        const ly = parentRect.top - bounds.top + BLEED;
                        const lw = Math.max(1, parentRect.width);
                        const lh = Math.max(1, parentRect.height);
                        const cx = lx + lw * 0.5;
                        const cy = ly + lh * 0.5;
                        const halfLen = (Math.abs(lw * vx) + Math.abs(lh * vy)) * 0.5;
                        const grad = ctx.createLinearGradient(
                            cx - vx * halfLen,
                            cy - vy * halfLen,
                            cx + vx * halfLen,
                            cy + vy * halfLen
                        );
                        grad.addColorStop(0, "#ffffff");
                        grad.addColorStop(0.35, "#d2f7f4");
                        grad.addColorStop(1, "#7ee8df");
                        ctx.fillStyle = grad;
                    } else {
                        ctx.fillStyle = style.color;
                    }

                    const probe = document.createElement("span");
                    probe.setAttribute("aria-hidden", "true");
                    probe.textContent = "\u200b";
                    probe.style.cssText = "display:inline-block;height:0;width:0;vertical-align:baseline;overflow:hidden;pointer-events:none;";
                    parent.insertBefore(probe, parent.firstChild);
                    const baseline = probe.getBoundingClientRect().top;
                    probe.remove();

                    const drawX = textRect.left - bounds.left + BLEED;
                    const drawY = baseline - bounds.top + BLEED;
                    ctx.fillText(text, drawX, drawY);
                    return;
                }
                if (node.nodeType === Node.ELEMENT_NODE && !node.classList.contains("liquid-title-canvas")) {
                    node.childNodes.forEach(paintNode);
                }
            };

            paintNode(title);

            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, off);

            const offsetX = PAD - BLEED;
            const offsetY = PAD - BLEED;
            imageRect = {
                x: offsetX / canvasCssW,
                y: 1 - (offsetY + texCssH) / canvasCssH,
                w: texCssW / canvasCssW,
                h: texCssH / canvasCssH
            };

            texReady = true;
            drawFrame(performance.now(), true);
        };

        const drawFrame = (now, staticFrame = false) => {
            if (destroyed || !texReady) return;
            resizeCanvas();

            const dt = staticFrame ? 0.016 : clamp((now - lastTime) / 1000, 0.001, 0.05);
            lastTime = now;

            if (!staticFrame) {
                const respRate = 2.8 + (clamp(FX.response, 1, 30) / 30) * 7.2;
                const follow = 1 - Math.exp(-respRate * dt);
                const prevX = smoothMouse[0];
                const prevY = smoothMouse[1];
                smoothMouse[0] += (targetMouse[0] - smoothMouse[0]) * follow;
                smoothMouse[1] += (targetMouse[1] - smoothMouse[1]) * follow;

                const rawVx = clamp(((smoothMouse[0] - prevX) * titleW) / dt / 900, -1.8, 1.8);
                const rawVy = clamp(((smoothMouse[1] - prevY) * titleH) / dt / 900, -1.8, 1.8);
                const velBlend = 1 - Math.exp(-8 * dt);
                velocity[0] += (rawVx - velocity[0]) * velBlend;
                velocity[1] += (rawVy - velocity[1]) * velBlend;

                const speed = Math.hypot(velocity[0], velocity[1]);
                if (speed > 0.028) {
                    const nx = velocity[0] / speed;
                    const ny = velocity[1] / speed;
                    if (!hasDirection) {
                        direction[0] = nx;
                        direction[1] = ny;
                        hasDirection = true;
                    } else {
                        const dirBlend = 1 - Math.exp(-5.2 * dt);
                        direction[0] += (nx - direction[0]) * dirBlend;
                        direction[1] += (ny - direction[1]) * dirBlend;
                        const dLen = Math.max(1e-5, Math.hypot(direction[0], direction[1]));
                        direction[0] /= dLen;
                        direction[1] /= dLen;
                    }
                }

                const normSpeed = clamp((speed - 0.045) / 0.52, 0, 1);
                const targetMotion = normSpeed * normSpeed * normSpeed * (normSpeed * (normSpeed * 6 - 15) + 10);
                const motionRate = targetMotion > motionVal ? 7.5 : 4;
                motionVal += (targetMotion - motionVal) * (1 - Math.exp(-motionRate * dt));
                if (targetMotion === 0 && motionVal < 0.0025) motionVal = 0;

                const movingNow = hoverTarget > 0 && now - lastMoveTime < 75;
                if (movingNow) {
                    fadeStart = 0;
                    fadeInitial = 0;
                    activityVal += (1 - activityVal) * (1 - Math.exp(-16 * dt));
                } else {
                    if (fadeStart === 0) {
                        fadeStart = now;
                        fadeInitial = activityVal;
                    }
                    const prog = clamp((now - fadeStart) / (FX.fadeOut * 1000), 0, 1);
                    const ease = prog * prog * prog * (prog * (prog * 6 - 15) + 10);
                    activityVal = fadeInitial * (1 - ease);
                    if (prog >= 1) activityVal = 0;
                }

                const hoverRate = hoverTarget > hoverVal ? 7 : 5;
                hoverVal += (hoverTarget - hoverVal) * (1 - Math.exp(-hoverRate * dt));
                if (hoverTarget === 0 && hoverVal < 0.002) hoverVal = 0;
            }

            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.useProgram(program);
            gl.bindTexture(gl.TEXTURE_2D, texture);

            const scaleW = clamp(titleW / 680, 0.95, 1.65);
            const boost = 1 + clamp((titleW - 1200) / 800, 0, 1) * 0.12;
            const strength = FX.strength * scaleW * boost;

            gl.uniform2f(U.resolution, canvasCssW, canvasCssH);
            gl.uniform4f(U.imageRect, imageRect.x, imageRect.y, imageRect.w, imageRect.h);
            gl.uniform2f(U.mouse, smoothMouse[0], smoothMouse[1]);
            gl.uniform2f(U.velocity, velocity[0], velocity[1]);
            gl.uniform2f(U.direction, direction[0], direction[1]);
            gl.uniform1f(U.motion, clamp(motionVal, 0, 1));
            gl.uniform1f(U.activity, clamp(activityVal, 0, 1));
            gl.uniform1f(U.hover, clamp(hoverVal, 0, 1));
            gl.uniform1f(U.time, now / 1000);
            gl.uniform1f(U.strength, strength);
            gl.uniform1f(U.trail, FX.trail);
            gl.uniform1f(U.radius, FX.radius / 100);
            gl.uniform1f(U.ripple, FX.ripple);
            gl.uniform1f(U.flow, FX.flow);
            gl.uniform1f(U.refraction, FX.refraction);
            gl.uniform1f(U.velocityAmount, FX.motion);
            gl.uniform1f(U.drift, FX.drift);

            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };

        const tick = (now) => {
            if (destroyed || !inView) {
                rafId = 0;
                return;
            }
            drawFrame(now, false);
            const active =
                hoverTarget > 0 ||
                hoverVal > 0.002 ||
                activityVal > 0.002 ||
                motionVal > 0.002 ||
                Math.hypot(velocity[0], velocity[1]) > 0.003;
            if (active) {
                rafId = requestAnimationFrame(tick);
            } else {
                drawFrame(now, true);
                rafId = 0;
            }
        };

        const ensureLoop = () => {
            if (destroyed || !inView || !texReady || rafId) return;
            lastTime = performance.now();
            rafId = requestAnimationFrame(tick);
        };

        const getUv = (event) => {
            const rect = canvas.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return null;
            return [
                clamp((event.clientX - rect.left) / rect.width, 0, 1),
                clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1)
            ];
        };

        const onPointerEnter = (event) => {
            if (event.pointerType === "touch") return;
            if (!texReady || !title.classList.contains("is-liquid-ready")) {
                rasterizeTitle();
            }
            const uv = getUv(event);
            if (!uv) return;
            targetMouse[0] = uv[0];
            targetMouse[1] = uv[1];
            smoothMouse[0] = uv[0];
            smoothMouse[1] = uv[1];
            velocity[0] = 0;
            velocity[1] = 0;
            hasDirection = false;
            motionVal = 0;
            activityVal = 0;
            fadeStart = 0;
            fadeInitial = 0;
            lastMoveTime = performance.now();
            hoverTarget = 1;
            ensureLoop();
        };

        const onPointerMove = (event) => {
            if (event.pointerType === "touch") return;
            const uv = getUv(event);
            if (!uv) return;
            if (!hoverTarget) {
                onPointerEnter(event);
                return;
            }
            targetMouse[0] = uv[0];
            targetMouse[1] = uv[1];
            lastMoveTime = performance.now();
            ensureLoop();
        };

        const onPointerLeave = () => {
            hoverTarget = 0;
            ensureLoop();
        };

        const localCtrl = new AbortController();
        title.addEventListener("pointerenter", onPointerEnter, { signal: localCtrl.signal });
        title.addEventListener("pointermove", onPointerMove, { signal: localCtrl.signal });
        title.addEventListener("pointerleave", onPointerLeave, { signal: localCtrl.signal });

        const ro = typeof ResizeObserver !== "undefined"
            ? new ResizeObserver(() => {
                if (destroyed) return;
                if (title.classList.contains("is-liquid-ready")) {
                    rasterizeTitle();
                }
            })
            : null;
        ro?.observe(title);

        const io = typeof IntersectionObserver !== "undefined"
            ? new IntersectionObserver(
                (entries) => {
                    inView = !!entries[0]?.isIntersecting;
                    if (!inView && rafId) {
                        cancelAnimationFrame(rafId);
                        rafId = 0;
                        hoverTarget = 0;
                        hoverVal = 0;
                        activityVal = 0;
                        motionVal = 0;
                        velocity[0] = 0;
                        velocity[1] = 0;
                        drawFrame(performance.now(), true);
                    }
                },
                { rootMargin: "200px 0px" }
            )
            : null;
        io?.observe(title);

        const themeObserver = typeof MutationObserver !== "undefined"
            ? new MutationObserver(() => {
                if (destroyed) return;
                if (title.classList.contains("is-liquid-ready")) {
                    rasterizeTitle();
                }
            })
            : null;
        themeObserver?.observe(document.body, { attributes: true, attributeFilter: ["class"] });

        let readyTimer = 0;
        let heroGateObserver = null;

        const activateWhenReady = () => {
            if (destroyed) return;
            rasterizeTitle();
        };

        const scheduleActivate = () => {
            if (!isHeroTitle) {
                activateWhenReady();
                return;
            }
            const heroSection = document.getElementById("home");
            const isGated = document.documentElement.classList.contains("js-hero-gate");
            if (!isGated || !heroSection) {
                activateWhenReady();
                return;
            }
            const waitAfterHeroReady = () => {
                activateWhenReady();
            };
            if (heroSection.classList.contains("is-hero-ready")) {
                waitAfterHeroReady();
            } else if (typeof MutationObserver !== "undefined") {
                heroGateObserver = new MutationObserver(() => {
                    if (heroSection.classList.contains("is-hero-ready")) {
                        heroGateObserver?.disconnect();
                        heroGateObserver = null;
                        waitAfterHeroReady();
                    }
                });
                heroGateObserver.observe(heroSection, { attributes: true, attributeFilter: ["class"] });
                readyTimer = window.setTimeout(activateWhenReady, 2200);
            } else {
                readyTimer = window.setTimeout(activateWhenReady, 1600);
            }
        };

        if (document.fonts && document.fonts.ready) {
            document.fonts.ready.then(() => {
                if (!destroyed) scheduleActivate();
            });
        } else {
            scheduleActivate();
        }

        return () => {
            destroyed = true;
            clearTimeout(readyTimer);
            if (rafId) cancelAnimationFrame(rafId);
            localCtrl.abort();
            ro?.disconnect();
            io?.disconnect();
            themeObserver?.disconnect();
            heroGateObserver?.disconnect();
            gl.deleteTexture(texture);
            gl.deleteBuffer(buffer);
            gl.deleteProgram(program);
            canvas.remove();
            title.classList.remove("is-liquid-ready");
        };
    };

    const unmountAll = () => {
        while (teardowns.length) {
            const fn = teardowns.pop();
            fn?.();
        }
    };

    const sync = () => {
        if (desktopQuery.matches) {
            if (!teardowns.length) {
                titles.forEach((t) => {
                    const td = mountTitle(t);
                    if (td) teardowns.push(td);
                });
            }
        } else {
            unmountAll();
        }
    };

    desktopQuery.addEventListener("change", sync, { signal });
    signal?.addEventListener("abort", unmountAll);
    sync();
}

async function writeClipboardText(text, signal) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        if (signal.aborted) return false;
        const focused = document.activeElement;
        const field = document.createElement("textarea");
        field.value = text;
        field.readOnly = true;
        field.style.position = "fixed";
        field.style.inset = "0 auto auto 0";
        field.style.opacity = "0";
        document.body.appendChild(field);

        try {
            field.select();
            return document.execCommand("copy");
        } catch {
            return false;
        } finally {
            field.remove();
            focused?.focus?.({ preventScroll: true });
        }
    }
}

function initContactCopy(signal) {
    const button = document.querySelector("#contact .contact-copy");
    const copy = button?.dataset.copy;
    if (!copy) return;

    const idleLabel = button.dataset.rollOriginal || button.textContent.trim();
    const copiedLabel = button.dataset.copied || idleLabel;
    let resetTimer;
    let pending = false;

    const reset = () => {
        window.clearTimeout(resetTimer);
        setRollLabel(button, idleLabel);
    };

    button.addEventListener("click", async () => {
        if (pending) return;
        reset();
        pending = true;
        const copied = await writeClipboardText(copy, signal);
        if (signal.aborted) return;
        pending = false;
        if (copied) {
            setRollLabel(button, copiedLabel);
            resetTimer = window.setTimeout(reset, 1600);
        }
    }, { signal });

    signal.addEventListener("abort", reset, { once: true });
}

function selectCommunityCommand(commandEl) {
    if (!commandEl) return;
    commandEl.setAttribute("tabindex", "0");
    commandEl.focus?.({ preventScroll: true });
    const selection = window.getSelection?.();
    if (!selection || typeof document.createRange !== "function") return;
    const range = document.createRange();
    range.selectNodeContents(commandEl);
    selection.removeAllRanges();
    selection.addRange(range);
}

function initCommunityInstallCopy(signal) {
    const section = document.querySelector("#community");
    if (!section) return;

    const isSpanish = document.documentElement.lang.toLowerCase().startsWith("es");
    const status = section.querySelector(".community-feedback");
    const commandEl = section.querySelector(".community-command");
    const button = section.querySelector("button[data-copy-command]");
    if (!status || !commandEl || !button) return;

    const command = button.dataset.copyCommand || commandEl.textContent.trim();
    let resetTimer;
    let pending = false;

    const reset = () => {
        window.clearTimeout(resetTimer);
        delete button.dataset.copied;
    };

    button.addEventListener("click", async () => {
        if (pending) return;
        pending = true;
        reset();
        status.textContent = "";
        delete status.dataset.error;

        const copied = await writeClipboardText(command, signal);
        if (signal.aborted) return;
        pending = false;
        if (copied) {
            button.dataset.copied = "true";
            status.textContent = isSpanish
                ? "Comando npx resp-vw install copiado."
                : "npx resp-vw install copied.";
            resetTimer = window.setTimeout(reset, 2000);
            return;
        }

        status.dataset.error = "true";
        status.textContent = isSpanish
            ? "No se pudo copiar. El comando quedó seleccionado para copiarlo a mano."
            : "Could not copy. The command is selected so you can copy it manually.";
        selectCommunityCommand(commandEl);
    }, { signal });

    signal.addEventListener("abort", () => {
        reset();
        status.textContent = "";
        delete status.dataset.error;
    }, { once: true });
}

let contactMarkMedia = null;

function initContactMark() {
    if (contactMarkMedia) {
        contactMarkMedia.revert();
        contactMarkMedia = null;
    }

    const mark = document.querySelector("#contact .contact-trisquel");
    const section = document.querySelector("#contact");
    if (!mark || !section || typeof window.gsap === "undefined" || typeof window.ScrollTrigger === "undefined") return;

    const gsap = window.gsap;
    gsap.registerPlugin(ScrollTrigger);
    contactMarkMedia = gsap.matchMedia();

    contactMarkMedia.add("all", () => {
        gsap.set(mark, { transformOrigin: "50% 50%" });
        gsap.fromTo(
            mark,
            { rotation: 0 },
            {
                rotation: 360,
                transformOrigin: "50% 50%",
                ease: "none",
                scrollTrigger: {
                    trigger: section,
                    start: "top 85%",
                    end: "bottom top",
                    scrub: 0.35,
                    id: "contact-trisquel",
                },
            }
        );
    });
}

function initExperienceScroll() {
    if (experienceMedia) {
        experienceMedia.revert();
        experienceMedia = null;
    }
    clearExperienceActiveState();

    if (typeof window.gsap === "undefined" || typeof window.ScrollTrigger === "undefined") return;

    const gsap = window.gsap;
    gsap.registerPlugin(ScrollTrigger);
    experienceMedia = gsap.matchMedia();

    experienceMedia.add("(min-width: 992px)", () => {
        const timeline = document.querySelector("#timeline .timeline");
        const items = timeline ? gsap.utils.toArray(timeline.querySelectorAll(".timeline-item")) : [];
        const section = document.querySelector("#timeline");
        if (!timeline || !section || !items.length) return;

        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("class", "timeline-graph");
        svg.setAttribute("aria-hidden", "true");
        const defs = document.createElementNS(ns, "defs");
        const clip = document.createElementNS(ns, "clipPath");
        clip.setAttribute("id", "timeline-graph-clip");
        const reveal = document.createElementNS(ns, "rect");
        reveal.setAttribute("x", "0");
        reveal.setAttribute("y", "0");
        reveal.setAttribute("width", "0");
        reveal.setAttribute("height", "0");
        clip.appendChild(reveal);
        defs.appendChild(clip);
        const group = document.createElementNS(ns, "g");
        group.setAttribute("clip-path", "url(#timeline-graph-clip)");
        const mainPath = document.createElementNS(ns, "path");
        mainPath.setAttribute("class", "timeline-graph-main");
        mainPath.setAttribute("stroke", "var(--graph-main)");
        svg.append(defs, mainPath, group);
        timeline.prepend(svg);
        timeline.classList.add("has-graph");

        const branchColors = ["--graph-1", "--graph-2", "--graph-3", "--graph-4", "--graph-5"];
        const branchPaths = items.map((item, index) => {
            const path = document.createElementNS(ns, "path");
            const color = branchColors[index % branchColors.length];
            path.setAttribute("class", "timeline-graph-branch");
            path.setAttribute("stroke", `var(${color})`);
            item.style.setProperty("--branch", `var(${color})`);
            group.appendChild(path);
            return path;
        });

        const draw = { progress: 0 };
        let graphHeight = 0;

        const branchPath = (mainX, yStart, y, lane) => {
            const span = y - yStart;
            if (span < 36) return "";
            const join = Math.max(56, Math.min(120, span * 0.34));
            if (span <= join * 2) {
                const mid = (yStart + y) / 2;
                return `M ${mainX} ${yStart} C ${mainX} ${yStart + span * 0.45}, ${lane} ${mid}, ${lane} ${mid} C ${lane} ${y - span * 0.2}, ${mainX} ${y}, ${mainX} ${y}`;
            }
            const yIn = yStart + join;
            const yOut = y - join;
            return `M ${mainX} ${yStart} C ${mainX} ${yStart + join * 0.72}, ${lane} ${yStart + join * 0.28}, ${lane} ${yIn} L ${lane} ${yOut} C ${lane} ${y - join * 0.28}, ${mainX} ${y - join * 0.72}, ${mainX} ${y}`;
        };

        const layout = () => {
            const styles = getComputedStyle(timeline);
            const rail = parseFloat(styles.getPropertyValue("--timeline-rail")) || 72;
            const mainX = parseFloat(styles.getPropertyValue("--timeline-main-x")) || 54;
            const timelineRect = timeline.getBoundingClientRect();
            graphHeight = Math.max(1, timelineRect.height);
            svg.setAttribute("viewBox", `0 0 ${rail} ${graphHeight}`);
            reveal.setAttribute("width", String(rail));

            const points = items.map((item) => {
                const dot = item.querySelector(".timeline-dot");
                if (!dot) return 0;
                const rect = dot.getBoundingClientRect();
                return rect.top + rect.height / 2 - timelineRect.top;
            });

            mainPath.setAttribute("d", `M ${mainX} 0 L ${mainX} ${graphHeight}`);

            points.forEach((y, index) => {
                const yStart = index === 0 ? 0 : points[index - 1];
                const side = index % 2 === 0 ? -1 : 1;
                const depth = index % 4 < 2 ? 46 : 28;
                const lane = mainX + side * depth;
                branchPaths[index].setAttribute("d", branchPath(mainX, yStart, y, lane));
            });

            reveal.setAttribute("height", String(graphHeight * draw.progress));
        };

        let layoutFrame = 0;
        const scheduleLayout = () => {
            cancelAnimationFrame(layoutFrame);
            layoutFrame = requestAnimationFrame(layout);
        };
        const resizeObserver = new ResizeObserver(scheduleLayout);
        resizeObserver.observe(timeline);
        ScrollTrigger.addEventListener("refresh", scheduleLayout);

        layout();
        gsap.to(draw, {
            progress: 1,
            ease: "none",
            onUpdate: () => {
                reveal.setAttribute("height", String(graphHeight * draw.progress));
            },
            scrollTrigger: {
                trigger: section,
                start: "top center",
                end: "bottom center",
                scrub: true,
                id: "experience-line",
            },
        });

        items.forEach((item, index) => {
            const sync = (self) => {
                item.classList.toggle("is-active", self.progress > 0 || self.isActive);
            };

            ScrollTrigger.create({
                trigger: item,
                start: "top center",
                end: "bottom top",
                id: `experience-item-${index}`,
                onUpdate: sync,
                onRefresh: sync,
            });
        });

        return () => {
            cancelAnimationFrame(layoutFrame);
            resizeObserver.disconnect();
            ScrollTrigger.removeEventListener("refresh", scheduleLayout);
            clearExperienceActiveState();
            svg.remove();
            timeline.classList.remove("has-graph");
            items.forEach((item) => item.style.removeProperty("--branch"));
        };
    });
}

function initSkillsAnimations() {
    const section = document.querySelector("#NewSkillsSection");
    if (!section || typeof window.gsap === "undefined" || typeof window.ScrollTrigger === "undefined") return;

    const gsap = window.gsap;
    gsap.registerPlugin(ScrollTrigger);

    const items = section.querySelectorAll(".skills-accordion-item");

    gsap.from(items, {
        scrollTrigger: {
            trigger: section,
            start: "top 82%",
            once: true,
        },
        y: 28,
        autoAlpha: 0,
        duration: 0.65,
        stagger: 0.09,
        ease: "power3.out",
    });
}

function loadStylesheet(href, id) {
    if (id && document.getElementById(id)) {
        return Promise.resolve();
    }

    if (document.querySelector(`link[rel="stylesheet"][href="${href}"]`)) {
        return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = href;
        if (id) link.id = id;
        link.media = "print";
        link.onload = () => {
            link.media = "all";
            resolve();
        };
        link.onerror = () => reject(new Error(`Failed to load stylesheet: ${href}`));
        document.head.appendChild(link);
    });
}

function scheduleDeviconLoad() {
    const triggers = [
        document.querySelector("#timeline"),
        document.querySelector("#NewSkillsSection"),
    ].filter(Boolean);

    const load = () => {
        loadStylesheet(DEVICON_CSS_URL, "devicon-css").catch(() => {});
    };

    if (!triggers.length || !("IntersectionObserver" in window)) {
        scheduleIdleTask(load, 2200);
        return;
    }

    const observer = new IntersectionObserver(
        (entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
                load();
                observer.disconnect();
            }
        },
        { rootMargin: "320px 0px", threshold: 0.01 }
    );

    triggers.forEach((node) => observer.observe(node));
}

function markHeroBackgroundReady() {
    const bg = document.querySelector(".hero-fluid-bg");
    if (bg) bg.classList.add("is-ready");
}

function markHeroContentReady() {
    const hero = document.querySelector("#home.hero-modern");
    if (hero) hero.classList.add("is-hero-ready");
}

function initHeroFluidBackground() {
    if (heroFluidInitStarted || typeof window.HeroFluidBg === "undefined") return;

    heroFluidInitStarted = true;

    const instance = window.HeroFluidBg.init({
        onReady: () => {
            heroFluidReady = true;
            markHeroBackgroundReady();
        },
    });

    if (instance?.destroy) {
        heroFluidCleanup = instance.destroy;
    }
}

function waitForHeroBackgroundReady(timeoutMs = 900) {
    return new Promise((resolve) => {
        const started = performance.now();

        const finish = () => {
            markHeroBackgroundReady();
            resolve();
        };

        const check = () => {
            const bg = document.querySelector(".hero-fluid-bg.is-ready");
            const canvas = document.querySelector("#hero-fluid-canvas");

            if (bg && canvas && canvas.width > 0 && canvas.height > 0) {
                requestAnimationFrame(() => requestAnimationFrame(finish));
                return;
            }

            if (performance.now() - started >= timeoutMs) {
                finish();
                return;
            }

            requestAnimationFrame(check);
        };

        check();
    });
}

function destroyHeroFluidBackground() {
    if (heroFluidCleanup) {
        heroFluidCleanup();
        heroFluidCleanup = null;
    } else if (typeof window.HeroFluidBg !== "undefined") {
        window.HeroFluidBg.destroy();
    }

    heroFluidReady = false;
    heroFluidInitStarted = false;
    document.querySelector(".hero-fluid-bg")?.classList.remove("is-ready");
}

async function startHeroTextAfterBackground() {
    const timeoutMs = isTouchMobileDevice() ? 700 : 900;

    if (!heroFluidReady) {
        initHeroFluidBackground();
    }

    await waitForHeroBackgroundReady(timeoutMs);
    await runHeroNativeAnimations();
}

async function runScrollGsapFeatures(signal) {
    if (scrollGsapReady) {
        killScrollTriggers();
        initProfileIntroAnimations(signal);
        initAboutMeAnimations();
        initSkillsAnimations();
        initExperienceScroll();
        initContactMark();
        initFloatingNavScrollSpy();
        refreshScrollTriggers();
        connectLenisToGsap();
        return;
    }

    if (scrollGsapLoading) return;
    scrollGsapLoading = true;

    try {
        await loadGsapScrollPlugins();
        if (signal?.aborted) return;

        if (typeof window.gsap === "undefined" || typeof window.ScrollTrigger === "undefined") {
            initFloatingNavScrollSpy();
            return;
        }

        initProfileIntroAnimations(signal);
        initAboutMeAnimations();
        initSkillsAnimations();
        initExperienceScroll();
        initContactMark();
        initFloatingNavScrollSpy();
        refreshScrollTriggers();
        connectLenisToGsap();
        scrollGsapReady = true;
    } catch (error) {
        initFloatingNavScrollSpy();
    } finally {
        scrollGsapLoading = false;
    }
}

function scheduleGsapInit({ skipHero = false, signal } = {}) {
    if (!skipHero) {
        startHeroTextAfterBackground();
    } else {
        markHeroContentReady();
        markHeroBackgroundReady();
    }

    if (scrollGsapReady) {
        scheduleIdleTask(() => {
            if (!signal?.aborted) runScrollGsapFeatures(signal);
        }, 200);
        return;
    }

    const requestScrollGsap = () => {
        if (scrollGsapReady || signal?.aborted) return;
        scheduleIdleTask(() => {
            if (!signal?.aborted) runScrollGsapFeatures(signal);
        }, isTouchMobileDevice() ? 150 : 300);
    };

    // Cargar ScrollTrigger tras interacción; en móvil también con touch y fallback.
    ["scroll", "pointerdown", "touchstart", "wheel", "keydown"].forEach((eventName) => {
        const options = eventName === "keydown" ? { once: true, signal } : { once: true, passive: true, signal };
        window.addEventListener(eventName, requestScrollGsap, options);
    });

    window.setTimeout(requestScrollGsap, isTouchMobileDevice() ? 700 : 800);
}

function isLanguageSwitchLink(anchor) {
    if (!anchor || !anchor.getAttribute("href")) return false;
    if (!anchor.closest(".lenguage")) return false;

    try {
        const url = new URL(anchor.href, location.href);
        if (url.origin !== location.origin) return false;
        const path = url.pathname.replace(/\/+$/, "") || "/";
        return /(?:^|\/)(index\.html|en\.html)$/i.test(path) || /\/EN$/i.test(path);
    } catch (_) {
        return false;
    }
}

function absolutizeAttribute(el, attr, base) {
    const value = el.getAttribute(attr);
    if (!value) return;
    if (
        value.startsWith("#") ||
        value.startsWith("mailto:") ||
        value.startsWith("tel:") ||
        value.startsWith("javascript:") ||
        value.startsWith("data:") ||
        value.startsWith("blob:")
    ) {
        return;
    }

    try {
        el.setAttribute(attr, new URL(value, base).href);
    } catch (_) {
        // keep original
    }
}

function prepareImportedDocument(doc, pageUrl) {
    const base = new URL(pageUrl, location.href);

    doc.querySelectorAll("script").forEach((node) => node.remove());
    doc.querySelectorAll("[src]").forEach((el) => absolutizeAttribute(el, "src", base));
    doc.querySelectorAll("[href]").forEach((el) => absolutizeAttribute(el, "href", base));
    doc.querySelectorAll("[srcset]").forEach((el) => {
        const srcset = el.getAttribute("srcset");
        if (!srcset) return;
        const rewritten = srcset
            .split(",")
            .map((part) => {
                const trimmed = part.trim();
                if (!trimmed) return trimmed;
                const bits = trimmed.split(/\s+/);
                const url = bits[0];
                const descriptor = bits.slice(1).join(" ");
                try {
                    const abs = new URL(url, base).href;
                    return descriptor ? `${abs} ${descriptor}` : abs;
                } catch (_) {
                    return trimmed;
                }
            })
            .join(", ");
        el.setAttribute("srcset", rewritten);
    });
}

function syncDocumentMeta(doc) {
    document.documentElement.lang = doc.documentElement.lang || document.documentElement.lang;
    document.title = doc.title || document.title;

    ["og:description", "og:locale", "og:url", "og:title"].forEach((property) => {
        const next = doc.querySelector(`meta[property="${property}"]`);
        const current = document.querySelector(`meta[property="${property}"]`);
        if (next && current) {
            current.setAttribute("content", next.getAttribute("content") || "");
        }
    });
}

async function softSwitchLanguage(url, { push = true } = {}) {
    if (languageSwitchInFlight) return;
    languageSwitchInFlight = true;

    try {
        const res = await fetch(url, { credentials: "same-origin" });
        if (!res.ok) throw new Error(`Language page fetch failed: ${res.status}`);

        const html = await res.text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        prepareImportedDocument(doc, url);

        destroyLenis();
        destroyHeroFluidBackground();
        heroAnimationsReady = false;
        document.querySelector("#home.hero-modern")?.classList.remove("is-hero-ready");

        syncDocumentMeta(doc);
        document.body.replaceChildren(...doc.body.childNodes);

        if (push) {
            history.pushState({ softLang: true }, "", url);
        }

        killScrollTriggers();
        bindPageInteractions({ skipHero: true, skipHeroBgInit: false });
        window.scrollTo(0, 0);
    } catch (error) {
        window.location.href = url;
    } finally {
        languageSwitchInFlight = false;
    }
}

function prefetchLanguageAlternate() {
    const link = document.querySelector(".lenguage a[href]");
    if (!link || !isLanguageSwitchLink(link)) return;

    const href = link.href;
    if (document.querySelector(`link[rel="prefetch"][href="${href}"]`)) return;

    const prefetch = document.createElement("link");
    prefetch.rel = "prefetch";
    prefetch.href = href;
    prefetch.as = "document";
    document.head.appendChild(prefetch);
}

function initLanguageSwitch(signal) {
    document.querySelectorAll(".lenguage a[href]").forEach((anchor) => {
        if (!isLanguageSwitchLink(anchor)) return;

        anchor.addEventListener(
            "click",
            (event) => {
                if (event.defaultPrevented) return;
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                    return;
                }

                event.preventDefault();
                softSwitchLanguage(anchor.href, { push: true });
            },
            { signal }
        );
    });

    scheduleIdleTask(prefetchLanguageAlternate, 1200);

    if (!popstateBound) {
        popstateBound = true;
        window.addEventListener("popstate", () => {
            softSwitchLanguage(location.href, { push: false });
        });
    }
}

function initProfileStats(signal) {
    const stats = document.querySelector("#profile-intro .profile-stats");
    if (!stats) return;

    const numbers = [...stats.querySelectorAll(".profile-stat-number")];
    if (!numbers.length) return;

    const frameIds = new Map();

    const reset = () => {
        numbers.forEach((el) => {
            el.textContent = "0";
        });
    };

    const stop = () => {
        frameIds.forEach((id) => cancelAnimationFrame(id));
        frameIds.clear();
    };

    signal?.addEventListener("abort", stop);

    const easeOut = (t) => 1 - Math.pow(1 - t, 3);

    const run = () => {
        stop();
        const start = performance.now();
        numbers.forEach((el) => {
            const target = Number(el.dataset.count) || 0;
            const duration = 700 + target * 55;
            el.textContent = "0";

            const tick = (now) => {
                const progress = Math.min(1, (now - start) / duration);
                el.textContent = String(progress < 1 ? Math.round(easeOut(progress) * target) : target);
                if (progress < 1) {
                    frameIds.set(el, requestAnimationFrame(tick));
                    return;
                }
                frameIds.delete(el);
            };

            frameIds.set(el, requestAnimationFrame(tick));
        });
    };

    let onScreen = false;
    const observer = new IntersectionObserver(
        (entries) => {
            const entry = entries[0];
            if (!entry) return;
            if (entry.intersectionRatio >= 0.35) {
                if (onScreen) return;
                onScreen = true;
                run();
                return;
            }
            if (entry.isIntersecting || !onScreen) return;
            onScreen = false;
            stop();
            reset();
        },
        { threshold: [0, 0.35] }
    );

    observer.observe(stats);
    signal?.addEventListener("abort", () => observer.disconnect());
}

function bindPageInteractions({ skipHero = false, skipHeroBgInit = false } = {}) {
    const signal = getPageSignal();
    signal.addEventListener("abort", () => {
        destroyLenis();
    });

    initMobileNav(signal);
    initDarkMode(signal);
    initSmoothScroll(signal);
    initHeaderScroll(signal);
    initCarouselControls(signal);
    initCertificateModal(signal);
    initCertificatesLoadMore(signal);
    initProjectsLoadMore(signal);
    initProjectReadMore(signal);
    initFormacionLoadMore(signal);
    initFormacionTranscript(signal);
    initFloatingNav(signal);
    initLanguageSwitch(signal);
    initSkillsAccordion(signal);
    if (typeof window.initGithubGraph === "function") {
        initGithubGraph(signal);
    }
    initTextRollHover(signal);
    initContactCopy(signal);
    initCommunityInstallCopy(signal);
    initLiquidTitles(signal);
    initAboutMeCursor(signal);
    initProfileTitleRotate(signal);
    initProfileStats(signal);
    scheduleDeviconLoad();

    if (!skipHeroBgInit) {
        initHeroFluidBackground();
    }

    scheduleGsapInit({ skipHero, signal });
    watchLenisConditions();
    initLenis();
}

function bootHeroCriticalPath() {
    if (document.querySelector("#hero-fluid-canvas")) {
        initHeroFluidBackground();
    }
}

if (document.readyState === "loading") {
    document.addEventListener(
        "DOMContentLoaded",
        () => {
            bootHeroCriticalPath();
            bindPageInteractions();
        },
        { once: true }
    );
} else {
    bootHeroCriticalPath();
    bindPageInteractions();
}
