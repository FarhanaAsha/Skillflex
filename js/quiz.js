"use strict";

(function () {
    const app = window.SkillFlex;
    const courseSelect = document.querySelector("#courseSelect");
    const quizForm = document.querySelector("#quizForm");
    if (!app || !courseSelect || !quizForm) return;

    const quizBank = {
        cse311: {
            shortName: "CSE 311",
            questions: [
                { text: "Which diagram shows interactions between actors and a system?", options: ["Use case diagram", "Data flow diagram", "Gantt chart", "ER diagram"], answer: 0, explanation: "A use case diagram connects external actors with the services or functions they use in a system." },
                { text: "What is the main purpose of a feasibility study?", options: ["To write program code", "To assess whether a project is practical", "To train users", "To design a database"], answer: 1, explanation: "A feasibility study checks technical, economic, operational, and schedule practicality before development begins." },
                { text: "In the SDLC, which phase normally follows system analysis?", options: ["Maintenance", "Testing", "System design", "Deployment"], answer: 2, explanation: "System design converts the requirements discovered during analysis into an architecture and implementation plan." }
            ]
        },
        cse313: {
            shortName: "CSE 313",
            questions: [
                { text: "Which SQL command removes all rows but keeps the table structure?", options: ["DROP", "TRUNCATE", "REMOVE", "ERASE"], answer: 1, explanation: "TRUNCATE removes all rows while preserving the table structure, whereas DROP removes the table itself." },
                { text: "A foreign key is mainly used to maintain which property?", options: ["Data encryption", "Referential integrity", "File compression", "Query speed"], answer: 1, explanation: "A foreign key references a key in another table so relationships cannot point to missing records." },
                { text: "Which normal form removes partial dependency?", options: ["1NF", "2NF", "3NF", "BCNF"], answer: 1, explanation: "Second Normal Form removes dependencies on only part of a composite primary key." }
            ]
        }
    };

    // Scores start with the authenticated member; no shared demo identity.
    const defaultLeaderboard = [];

    // Keep five distinct course questions available even when the server is offline.
    quizBank.cse311.questions.push(
        { text: "Which is a non-functional requirement?", options: ["Users can log in", "Users can post tasks", "Search responds within two seconds", "Users can browse tasks"], answer: 2, explanation: "Response time specifies a quality constraint rather than a system function." },
        { text: "What does a data flow diagram show?", options: ["Data moving through processes", "Class inheritance", "Project deadlines", "Screen colors"], answer: 0, explanation: "A DFD models processes, data flows, data stores, and external entities." }
    );
    quizBank.cse313.questions.push(
        { text: "Which SQL clause filters groups after aggregation?", options: ["WHERE", "ORDER BY", "HAVING", "SELECT"], answer: 2, explanation: "HAVING filters aggregated groups, whereas WHERE filters input rows." },
        { text: "Which ACID property makes a transaction all-or-nothing?", options: ["Atomicity", "Consistency", "Isolation", "Durability"], answer: 0, explanation: "Atomicity ensures either every operation in a transaction succeeds or none take effect." }
    );

    // Offline definitions and study templates mirror the backend quiz fallback.
    const topicConcepts = {
        "compiler-design": [
            ["Lexical analysis", "Converts source characters into tokens"],
            ["Parsing", "Checks token structure against a grammar"],
            ["Semantic analysis", "Checks types and other meaning-related constraints"],
            ["Code optimization", "Improves intermediate code while preserving program behavior"],
            ["Code generation", "Translates an intermediate representation into target code"]
        ],
        "microprocessors": [
            ["Program counter", "Stores the address of the next instruction"],
            ["Arithmetic logic unit", "Performs arithmetic and logical operations"],
            ["Interrupt", "Requests processor attention for an event"],
            ["Address bus", "Carries the address of a memory or I/O location"],
            ["Register", "Provides small, fast storage within the processor"]
        ],
        "machine-learning": [
            ["Supervised learning", "Learns from examples with known target labels"],
            ["Unsupervised learning", "Finds patterns in data without target labels"],
            ["Overfitting", "Fits training data closely but generalizes poorly"],
            ["Test set", "Evaluates the trained model on held-out examples"],
            ["Classification", "Predicts discrete category labels"]
        ],
        "software-engineering": [
            ["Unit testing", "Checks individual units of software in isolation"],
            ["Version control", "Tracks and manages changes to source files"],
            ["Requirements analysis", "Determines stakeholder needs and system constraints"],
            ["Regression testing", "Checks whether changes break previously working behavior"],
            ["Code review", "Examines code changes to find defects and improve quality"]
        ],
        "sql-joins": [
            ["INNER JOIN", "Returns only rows matching the join condition in both tables"],
            ["LEFT JOIN", "Keeps all left-table rows and any matching right-table rows"],
            ["RIGHT JOIN", "Keeps all right-table rows and any matching left-table rows"],
            ["FULL OUTER JOIN", "Keeps matched rows and unmatched rows from either table"],
            ["CROSS JOIN", "Returns every combination of rows from the two tables"]
        ]
    };
    const topicAliases = {
        "compiler-design": ["compiler design", "compilers"],
        "microprocessors": ["microprocessors", "microprocessor"],
        "machine-learning": ["machine learning"],
        "software-engineering": ["software engineering"],
        "sql-joins": ["sql joins", "sql join"],
        "cse311": ["cse 311", "system analysis & design", "system analysis and design"],
        "cse313": ["cse 313", "database systems"]
    };
    const studyTemplates = [
        {
            text: "When learning __QUIZ_SUBJECT__, which approach best checks your understanding of a new concept?",
            options: ["Explain it in your own words and work through an example", "Memorize only its spelling", "Skip all examples", "Assume familiar words mean the same thing everywhere"],
            answer: 0,
            explanation: "Explaining and applying a concept helps reveal gaps in your understanding of __QUIZ_SUBJECT__."
        },
        {
            text: "When solving a problem about __QUIZ_SUBJECT__, what should you establish first?",
            options: ["The given information, assumptions, and required result", "An answer chosen at random", "The longest available formula", "The conclusion before reading the problem"],
            answer: 0,
            explanation: "Identifying inputs, assumptions, and the goal helps select an appropriate method."
        },
        {
            text: "Which is the strongest way to assess a claim about __QUIZ_SUBJECT__?",
            options: ["Check its reasoning and evidence against a reliable reference", "Accept it because it is repeated often", "Trust it only because it is short", "Ignore any contradictory evidence"],
            answer: 0,
            explanation: "Reliable evidence and sound reasoning support claims more effectively than repetition."
        },
        {
            text: "After making a mistake in a __QUIZ_SUBJECT__ practice problem, what is the most useful next step?",
            options: ["Identify the mistaken step and retry a similar problem", "Memorize the wrong answer", "Avoid the topic permanently", "Repeat the same steps without checking them"],
            answer: 0,
            explanation: "Finding the cause of an error and practicing the corrected method improves understanding."
        },
        {
            text: "How can you check whether a proposed solution in __QUIZ_SUBJECT__ is reliable?",
            options: ["Test it against the requirements and relevant edge cases", "Check only how long it looks", "Ignore its assumptions", "Use only examples that already agree with it"],
            answer: 0,
            explanation: "Checking requirements, assumptions, and edge cases can expose weaknesses in a solution."
        }
    ];

    function topicStudyQuestions(subject) {
        return studyTemplates.map((question) => ({ ...question,
            text: question.text.replaceAll("__QUIZ_SUBJECT__", () => subject),
            explanation: question.explanation.replaceAll("__QUIZ_SUBJECT__", () => subject)
        }));
    }

    const questionTotal = 5;
    const customTopic = document.querySelector("#customTopic");
    const subjectHeading = document.querySelector("#quizSubject");
    const newQuizButton = document.querySelector("#newQuizButton");
    const loadingStatus = document.querySelector("#quizLoading");
    const submitButton = quizForm.querySelector('button[type="submit"]');
    let activeQuestions = [];
    let activeCourseKey = courseSelect.value;
    let requestVersion = 0;
    let pendingController;
    let loading = false;

    function shuffled(items) {
        const result = [...items];
        for (let index = result.length - 1; index > 0; index -= 1) {
            const other = Math.floor(Math.random() * (index + 1));
            [result[index], result[other]] = [result[other], result[index]];
        }
        return result;
    }

    function localQuestions(courseKey, subject, isCustom) {
        const normalized = subject.toLowerCase().replace(/\s+/g, " ").split(": ").pop();
        const matched = Object.keys(topicAliases).find((key) => [key, ...topicAliases[key]].includes(normalized));
        const key = matched || (!isCustom ? courseKey : null);
        let pool = quizBank[key]?.questions;
        if (!pool && topicConcepts[key]) {
            pool = topicConcepts[key].map(([term, definition]) => ({
                text: `In ${subject}, which description best matches "${term}"?`,
                options: [definition, ...topicConcepts[key].map(([, other]) => other).filter((other) => other !== definition).slice(0, 3)],
                answer: 0, explanation: `${term}: ${definition}.`
            }));
        }
        if (!pool) pool = topicStudyQuestions(subject);
        const questions = [];
        while (questions.length < questionTotal) {
            questions.push(...shuffled(pool).slice(0, questionTotal - questions.length));
        }
        return questions.map((question) => {
            const order = shuffled([0, 1, 2, 3]);
            return { ...question, options: order.map((index) => question.options[index]), answer: order.indexOf(question.answer) };
        });
    }

    function validQuestions(questions) {
        return Array.isArray(questions) && questions.length === questionTotal && questions.every((question) =>
            question && typeof question.text === "string" && question.text.trim() &&
            typeof question.explanation === "string" && question.explanation.trim() &&
            Array.isArray(question.options) && question.options.length === 4 &&
            question.options.every((option) => typeof option === "string" && option.trim()) &&
            new Set(question.options).size === 4 &&
            Number.isInteger(question.answer) && question.answer >= 0 && question.answer <= 3
        ) && new Set(questions.map((question) => question.text)).size === questionTotal;
    }

    async function loadQuiz() {
        const version = ++requestVersion;
        if (pendingController) pendingController.abort();
        const controller = new AbortController();
        pendingController = controller;
        const customName = customTopic.value.trim().replace(/\s+/g, " ").slice(0, 200);
        const subject = customName || courseSelect.selectedOptions[0].textContent;
        // Preserve existing dropdown attempt keys; normalize custom topics for duplicate protection.
        const courseKey = customName ? `topic:${customName.toLowerCase()}` : courseSelect.value;
        subjectHeading.textContent = subject;
        const timeout = setTimeout(() => controller.abort(), 8000);
        loading = true;
        newQuizButton.disabled = true;
        submitButton.disabled = true;
        quizForm.hidden = true;
        quizForm.setAttribute("aria-busy", "true");
        loadingStatus.hidden = false;
        document.querySelector("#quizResult").hidden = true;
        let questions;
        try {
            const data = await app.apiRequest("/api/generate-quiz", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ course_code: customName ? "" : courseKey, course_name: subject }),
                signal: controller.signal
            });
            if (!validQuestions(data.questions)) throw new Error("Invalid quiz");
            questions = data.questions;
        } catch {
            questions = localQuestions(courseKey, subject, Boolean(customName));
        } finally {
            clearTimeout(timeout);
        }
        // A slower previous course request must not overwrite the latest selection.
        if (version !== requestVersion) return;
        activeCourseKey = courseKey;
        activeQuestions = questions;
        renderQuestions();
        loading = false;
        loadingStatus.hidden = true;
        quizForm.hidden = false;
        quizForm.setAttribute("aria-busy", "false");
        newQuizButton.disabled = false;
        submitButton.disabled = false;
    }

    function renderQuestions() {
        const questionContainer = document.querySelector("#quizQuestions");

        questionContainer.innerHTML = activeQuestions.map((question, questionIndex) => `
            <fieldset class="question-block">
                <legend><span class="question-number">${questionIndex + 1}.</span>${app.escapeHtml(question.text)}</legend>
                ${question.options.map((option, optionIndex) => `
                    <label class="option-label">
                        <input type="radio" name="question-${questionIndex}" value="${optionIndex}" required>
                        <span>${app.escapeHtml(option)}</span>
                    </label>
                `).join("")}
                <div class="answer-explanation" data-answer-explanation role="status" hidden></div>
            </fieldset>
        `).join("");

        document.querySelector("#questionCount").textContent = `${activeQuestions.length} questions`;
        document.querySelector("#quizResult").hidden = true;
    }

    function getLeaderboard() {
        const leaderboard = app.readStorage(app.STORAGE_KEYS.leaderboard, defaultLeaderboard);
        const identity = app.getIdentity();
        if (!identity) return [];
        let currentStudent = leaderboard.find((student) => student.current);
        if (!currentStudent) {
            currentStudent = { student_id: identity.student_id, name: identity.full_name, details: identity.role, current: true, points: 0 };
            leaderboard.push(currentStudent);
        }

        if (currentStudent) {
            currentStudent.name = `${identity.full_name} (You)`;
            currentStudent.details = `${identity.role} | ${identity.student_id}`;
            app.writeStorage(app.STORAGE_KEYS.leaderboard, leaderboard);
        }

        return leaderboard;
    }

    function renderLeaderboard() {
        const leaderboard = getLeaderboard().sort((first, second) => second.points - first.points);
        document.querySelector("#leaderboardList").innerHTML = leaderboard.map((student, index) => `
            <li class="leader-row${student.current ? " current-user" : ""}">
                <span class="rank">${index + 1}</span>
                <span class="leader-name"><strong>${app.escapeHtml(student.name)}</strong><small>${app.escapeHtml(student.details)}</small></span>
                <span class="leader-points">${student.points} pts</span>
            </li>
        `).join("");
    }

    function updateWeeklyGoal() {
        const attempts = app.readStorage(app.STORAGE_KEYS.quizAttempts, []);
        const completed = Math.min(3 + attempts.length, 5);
        document.querySelector("#weeklyGoalText").textContent = `${completed} / 5 quizzes`;
        document.querySelector("#weeklyGoalBar").style.width = `${completed * 20}%`;
    }

    function addLeaderboardPoints(points) {
        const leaderboard = getLeaderboard();
        const currentStudent = leaderboard.find((student) => student.current);
        currentStudent.points += points;
        app.writeStorage(app.STORAGE_KEYS.leaderboard, leaderboard);
    }

    function gradeQuiz(event) {
        event.preventDefault();
        if (loading || !activeQuestions.length || !quizForm.reportValidity()) return;
        const courseKey = activeCourseKey;
        const attempts = app.readStorage(app.STORAGE_KEYS.quizAttempts, []);
        let score = 0;

        activeQuestions.forEach((question, questionIndex) => {
            const selectedAnswer = quizForm.querySelector(`input[name="question-${questionIndex}"]:checked`);
            const inputs = quizForm.querySelectorAll(`input[name="question-${questionIndex}"]`);
            const explanationBox = inputs[0].closest(".question-block").querySelector("[data-answer-explanation]");

            explanationBox.hidden = true;
            explanationBox.textContent = "";

            inputs.forEach((input) => {
                const label = input.closest(".option-label");
                label.classList.remove("correct", "wrong");
                if (Number(input.value) === question.answer) label.classList.add("correct");
            });

            if (Number(selectedAnswer.value) === question.answer) {
                score += 1;
            } else {
                selectedAnswer.closest(".option-label").classList.add("wrong");
                const correctAnswer = question.options[question.answer];
                explanationBox.textContent = `✓ Correct Answer: ${correctAnswer} — ${question.explanation}`;
                explanationBox.hidden = false;
            }
        });

        const points = score * 10;
        const result = document.querySelector("#quizResult");
        const alreadyCompleted = attempts.includes(courseKey);
        result.textContent = `${app.getIdentity().full_name}, you scored ${score}/${activeQuestions.length}. ${points} points earned!`;

        if (alreadyCompleted) {
            result.textContent += " This practice attempt does not add duplicate leaderboard points.";
        } else {
            attempts.push(courseKey);
            app.writeStorage(app.STORAGE_KEYS.quizAttempts, attempts);
            addLeaderboardPoints(points);
            renderLeaderboard();
            updateWeeklyGoal();
        }

        result.hidden = false;
        result.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    courseSelect.addEventListener("change", loadQuiz);
    newQuizButton.addEventListener("click", loadQuiz);
    customTopic.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            loadQuiz();
        }
    });
    quizForm.addEventListener("submit", gradeQuiz);
    app.ready.then(() => {
        loadQuiz();
        renderLeaderboard();
        updateWeeklyGoal();
    });
})();
