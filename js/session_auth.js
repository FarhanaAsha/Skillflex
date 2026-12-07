"use strict";

/*
 * Shared SkillFlex helpers.
 * Identity, tasks, bids, chat, and wallet use Flask. Quiz uses per-user browser storage.
 */
(function () {
    const AUTH_SESSION_KEY = "skillflex_user";
    document.body.classList.add("auth-locked");
    let initialAuthSession = null;

    // The previous authentication implementation used this key. Removing it
    // prevents an old demo session from bypassing the new hard gateway.
    try {
        localStorage.removeItem("skillflex.identity");
        localStorage.removeItem(AUTH_SESSION_KEY);
        const savedSession = sessionStorage.getItem(AUTH_SESSION_KEY);
        initialAuthSession = savedSession ? JSON.parse(savedSession) : null;
    } catch (error) {
        console.warn("SkillFlex authentication storage could not be checked:", error);
        try {
            sessionStorage.removeItem(AUTH_SESSION_KEY);
        } catch (storageError) {
            console.warn("Invalid SkillFlex session could not be removed:", storageError);
        }
    }

    let currentIdentity = null;
    let authToken = initialAuthSession?.token || "";
    let resolveReady;
    const ready = new Promise((resolve) => { resolveReady = resolve; });

    const STORAGE_KEYS = {
        leaderboard: "skillflex.leaderboard",
        quizAttempts: "skillflex.quizAttempts"
    };

    // Keep fetched tasks in memory for rendering and the frontend bid dialog.
    let tasks = [];

    function copy(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function readStorage(key, fallback) {
        try {
            const storedValue = localStorage.getItem(`${key}:${currentIdentity?.student_id || "guest"}`);
            return storedValue ? JSON.parse(storedValue) : copy(fallback);
        } catch (error) {
            console.warn("SkillFlex storage could not be read:", error);
            return copy(fallback);
        }
    }

    function writeStorage(key, value) {
        try {
            localStorage.setItem(`${key}:${currentIdentity?.student_id || "guest"}`, JSON.stringify(value));
            return true;
        } catch (error) {
            console.warn("SkillFlex storage could not be updated:", error);
            return false;
        }
    }

    // Send JSON to Flask and show its validation message if the request fails.
    async function apiRequest(url, options = {}) {
        if (location.protocol === "file:") {
            throw new Error("Open http://127.0.0.1:5000 after starting python campus_server.py to verify your identity.");
        }
        const headers = new Headers(options.headers || {});
        if (authToken) headers.set("Authorization", `Bearer ${authToken}`);
        let response;
        try {
            response = await fetch(url, { ...options, headers, signal: options.signal || AbortSignal.timeout(12000) });
        } catch (error) {
            if (options.signal?.aborted) throw error;
            throw new Error("Cannot reach SkillFlex. Start python campus_server.py, open http://127.0.0.1:5000, and try again.");
        }
        let data;
        try {
            data = await response.json();
        } catch {
            throw new Error("SkillFlex returned an invalid response. Open the site through the Flask server and try again.");
        }
        if (!response.ok) {
            const error = new Error(data.error || "Request failed. Please try again.");
            error.status = response.status;
            throw error;
        }
        return data;
    }

    function getTasks() {
        return tasks;
    }

    async function loadTasks() {
        tasks = await apiRequest("/api/tasks");
        return tasks;
    }

    async function createTask(task) {
        const savedTask = await apiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(task)
        });
        tasks.unshift(savedTask);
        return savedTask;
    }

    function escapeHtml(value) {
        const temporaryElement = document.createElement("div");
        temporaryElement.textContent = String(value);
        return temporaryElement.innerHTML;
    }

    function formatMoney(amount) {
        return new Intl.NumberFormat("en-BD", {
            minimumFractionDigits: Number(amount) % 1 === 0 ? 0 : 2,
            maximumFractionDigits: 2
        }).format(Number(amount));
    }

    function formatDate(dateValue) {
        const date = new Date(`${dateValue}T00:00:00`);
        if (Number.isNaN(date.getTime())) return dateValue;
        return new Intl.DateTimeFormat("en-GB", {
            day: "2-digit",
            month: "short",
            year: "numeric"
        }).format(date);
    }

    let toastTimer;
    function notify(message) {
        const toast = document.querySelector("#toast");
        if (!toast) return;

        clearTimeout(toastTimer);
        toast.textContent = message;
        toast.classList.add("show");
        toastTimer = setTimeout(() => toast.classList.remove("show"), 3200);
    }

    function setupNavigation() {
        const menuButton = document.querySelector(".menu-button");
        const menu = document.querySelector("#mainMenu");
        if (!menuButton || !menu) return;

        menuButton.addEventListener("click", () => {
            const isOpen = menu.classList.toggle("open");
            menuButton.setAttribute("aria-expanded", String(isOpen));
            menuButton.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");
        });

        menu.addEventListener("click", (event) => {
            if (!event.target.matches("a")) return;
            menu.classList.remove("open");
            menuButton.setAttribute("aria-expanded", "false");
        });
    }

    function applyIdentityPermissions(identity) {
        const categorySelect = document.querySelector("#taskCategory");
        if (!categorySelect) return;

        const existingResearchOption = categorySelect.querySelector("[data-faculty-category]");
        if (identity && identity.role.startsWith("Faculty") && !existingResearchOption) {
            const option = document.createElement("option");
            option.value = "Research Assistance";
            option.textContent = "Research Assistance";
            option.dataset.facultyCategory = "true";
            categorySelect.append(option);
        } else if ((!identity || !identity.role.startsWith("Faculty")) && existingResearchOption) {
            existingResearchOption.remove();
        }
    }

    async function setupIdentityVerification() {
        const loginButtons = document.querySelectorAll("[data-login-button]");
        if (loginButtons.length === 0) return;

        document.body.insertAdjacentHTML("beforeend", `
            <section class="auth-gateway" id="authGateway" role="dialog" aria-modal="true" aria-labelledby="gatewayTitle" hidden>
                <div class="gateway-card">
                    <div class="gateway-brand" aria-label="SkillFlex BUBT Campus Network">
                        <span class="gateway-mark" aria-hidden="true">SF</span>
                        <span><strong>SkillFlex</strong><small>BUBT Campus Network</small></span>
                    </div>
                    <p class="eyebrow">Campus verification</p>
                    <h1 id="gatewayTitle">Verify before entering SkillFlex</h1>
                    <p class="gateway-intro">Enter your 11-digit BUBT ID to continue.</p>
                    <form class="gateway-form" id="identityForm" novalidate>
                        <div class="form-group">
                            <label for="identityInput">11-digit BUBT ID</label>
                            <input id="identityInput" name="identity" type="text" autocomplete="username" placeholder="20245103069" required>
                            <small class="field-help">Directory IDs use fixed names and roles. Other IDs receive a test member profile.</small>
                        </div>
                        <div class="verification-result" id="identityResult" role="status" aria-live="polite" hidden></div>
                        <button class="button primary-button gateway-submit" type="submit">Verify Identity &amp; Enter SkillFlex</button>
                        <button class="reset-login-button" id="resetLoginButton" type="button">Reset &amp; Test Fresh Login</button>
                    </form>
                    <div class="gateway-trust"><span>✓ Tab-only verification session</span><span>✓ BUBT identities only</span></div>
                </div>
            </section>
        `);

        const gateway = document.querySelector("#authGateway");
        const form = document.querySelector("#identityForm");
        const input = document.querySelector("#identityInput");
        const result = document.querySelector("#identityResult");
        const resetButton = document.querySelector("#resetLoginButton");
        let gatewayTimer;

        function saveIdentity(identity) {
            try {
                sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(identity));
                return true;
            } catch (error) {
                console.warn("SkillFlex verification session could not be saved:", error);
                return false;
            }
        }

        function getBadgeLabel(identity) {
            return `${identity.full_name} | ${identity.student_id}`;
        }

        function updateHeaderBadge(identity) {
            loginButtons.forEach((button) => {
                button.classList.toggle("verified", Boolean(identity));
                button.querySelector(".login-icon").textContent = identity ? "✓" : "○";
                button.querySelector("[data-login-label]").textContent = identity
                    ? getBadgeLabel(identity)
                    : "Student / Faculty Login";
                button.setAttribute("aria-label", identity
                    ? `${identity.full_name}: ${identity.student_id}. Logout or switch account.`
                    : "Student or faculty login");
                button.title = identity
                    ? `${identity.full_name} | ${identity.student_id} | ${identity.role}. Logout / Switch Account`
                    : "Verify BUBT identity";
            });
            currentIdentity = identity;
            applyIdentityPermissions(identity);
            renderIdentity();
        }

        function showResult(message, type) {
            result.textContent = message;
            result.className = `verification-result ${type}`;
            result.hidden = false;
        }

        function lockSite(message) {
            clearTimeout(gatewayTimer);
            updateHeaderBadge(null);
            document.documentElement.classList.remove("auth-pending");
            document.body.classList.add("auth-locked");
            document.body.classList.remove("is-authenticated");
            gateway.hidden = false;
            gateway.classList.remove("is-leaving");
            input.value = "";

            if (message) {
                showResult(message, "info");
            } else {
                result.hidden = true;
            }

            window.setTimeout(() => input.focus(), 0);
        }

        function unlockSite(identity, animate) {
            updateHeaderBadge(identity);
            resolveReady(identity);
            window.dispatchEvent(new CustomEvent("skillflex:identity", { detail: identity }));
            document.documentElement.classList.remove("auth-pending");
            document.body.classList.remove("auth-locked");
            document.body.classList.add("is-authenticated");

            if (!animate) {
                gateway.hidden = true;
                return;
            }

            gateway.classList.add("is-leaving");
            gatewayTimer = window.setTimeout(() => {
                gateway.hidden = true;
                gateway.classList.remove("is-leaving");
            }, 320);
        }

        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const studentId = input.value.trim();
            if (!/^\d{11}$/.test(studentId)) {
                showResult("Enter an 11-digit BUBT ID.", "error");
                input.focus();
                return;
            }

            const submitButton = form.querySelector('[type="submit"]');
            submitButton.disabled = true;
            try {
                const data = await apiRequest("/api/login", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ student_id: studentId })
                });
                const session = { ...data.user, token: data.token };
                authToken = data.token;
                if (!saveIdentity(session)) {
                    showResult("Please allow session storage and try again.", "error");
                    return;
                }
                showResult("Login successful. Opening SkillFlex...", "success");
                unlockSite(session, true);
                notify(`Welcome, ${session.full_name}!`);
            } catch (error) {
                showResult(error.message || "Could not connect to Flask.", "error");
            } finally {
                submitButton.disabled = false;
            }
        });

        async function clearIdentity() {
            try {
                if (authToken) await apiRequest("/api/logout", { method: "POST" });
            } catch (error) {
                console.warn(error.message);
            }
            sessionStorage.removeItem(AUTH_SESSION_KEY);
            authToken = "";
            location.reload();
        }
        resetButton.addEventListener("click", clearIdentity);
        loginButtons.forEach((button) => button.addEventListener("click", clearIdentity));

        // Restore only after checking the token with SQLite; cached names never establish identity.
        if (authToken) {
            try {
                const data = await apiRequest("/api/session");
                const identity = { ...data.user, token: authToken };
                saveIdentity(identity);
                unlockSite(identity, false);
                return;
            } catch (error) {
                sessionStorage.removeItem(AUTH_SESSION_KEY);
                authToken = "";
                lockSite(error.message);
                return;
            }
        }
        lockSite();
    }

    function renderIdentity() {
        const identity = currentIdentity;
        const avatar = document.querySelector("#welcomeAvatar");
        const name = document.querySelector("#welcomeName");
        const details = document.querySelector("#welcomeDepartment");
        if (avatar) avatar.textContent = identity ? identity.full_name.split(/\s+/).slice(0, 2).map(word => word[0]).join("") : "SF";
        if (name) name.textContent = identity ? `Welcome, ${identity.full_name}` : "Welcome to SkillFlex";
        if (details) details.textContent = identity ? `${identity.role} | ${identity.student_id}` : "Verify your BUBT identity to continue";
    }

    function setupIntegrityPolicy() {
        const policyButtons = document.querySelectorAll("[data-policy-button]");
        if (policyButtons.length === 0) return;

        document.body.insertAdjacentHTML("beforeend", `
            <dialog class="modal policy-modal" id="policyModal" aria-labelledby="policyModalTitle">
                <div class="modal-header">
                    <div><p class="eyebrow">Responsible collaboration</p><h2 id="policyModalTitle">Academic Integrity Policy</h2></div>
                    <button class="modal-close" type="button" data-close-dialog aria-label="Close">×</button>
                </div>
                <p class="modal-intro">SkillFlex supports learning through guided help. It is not a marketplace for submitting someone else's work as your own.</p>
                <div class="policy-grid">
                    <section class="policy-panel allowed"><h3>✓ Campus-compliant use</h3><ul><li>Peer tutoring and concept explanations</li><li>Debugging guidance and code review</li><li>Technical consultation and study support</li><li>Faculty-led Research Assistant opportunities</li></ul></section>
                    <section class="policy-panel prohibited"><h3>× Not permitted</h3><ul><li>Completing live exams or graded labs</li><li>Submitting third-party work as your own</li><li>Impersonating another student</li><li>Sharing restricted question papers</li></ul></section>
                </div>
                <p class="policy-note"><strong>Why this is compliant:</strong> legitimate tasks develop understanding, improve technical skills, and keep authorship with the enrolled student. Users remain responsible for following BUBT course and campus rules.</p>
                <div class="modal-actions"><button class="button primary-button" type="button" data-close-dialog>I understand</button></div>
            </dialog>
        `);

        const policyModal = document.querySelector("#policyModal");
        policyButtons.forEach((button) => button.addEventListener("click", () => policyModal.showModal()));
    }

    function setupDialogs() {
        document.addEventListener("click", (event) => {
            const closeButton = event.target.closest("[data-close-dialog]");
            if (closeButton) closeButton.closest("dialog").close();
        });

        document.querySelectorAll("dialog").forEach((dialog) => {
            dialog.addEventListener("click", (event) => {
                if (dialog.dataset.staticBackdrop === "true") return;
                const box = dialog.getBoundingClientRect();
                const clickedOutside = event.clientX < box.left || event.clientX > box.right ||
                    event.clientY < box.top || event.clientY > box.bottom;
                if (clickedOutside) dialog.close();
            });
        });
    }

    function setupHomePage() {
        renderIdentity();

        const taskCount = document.querySelector("#homeTaskCount");
        if (taskCount) {
            taskCount.textContent = "...";
            loadTasks().then((savedTasks) => {
                taskCount.textContent = savedTasks.length;
            }).catch(() => {
                taskCount.textContent = "Unavailable";
                notify("Could not load tasks. Check that Flask is running.");
            });
        }

        const reviewForm = document.querySelector("#reviewForm");
        if (reviewForm) {
            reviewForm.addEventListener("submit", (event) => {
                event.preventDefault();
                const rating = new FormData(reviewForm).get("rating");
                reviewForm.reset();
                notify(`Thank you! Your ${rating}-star review was submitted.`);
            });
        }

        const disputeButton = document.querySelector("#raiseDisputeButton");
        const disputeModal = document.querySelector("#disputeModal");
        if (disputeButton && disputeModal) {
            disputeButton.addEventListener("click", () => disputeModal.showModal());
        }
    }

    window.SkillFlex = {
        ready,
        apiRequest,
        getIdentity: () => currentIdentity,
        STORAGE_KEYS,
        readStorage,
        writeStorage,
        getTasks,
        loadTasks,
        createTask,
        escapeHtml,
        formatMoney,
        formatDate,
        notify
    };

    document.querySelectorAll("[data-current-year]").forEach((element) => {
        element.textContent = new Date().getFullYear();
    });

    setupIdentityVerification();
    setupNavigation();
    setupIntegrityPolicy();
    setupDialogs();
    setupHomePage();
})();
