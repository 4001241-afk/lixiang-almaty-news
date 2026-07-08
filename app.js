const state = {
  articles: [],
  query: "",
  topic: "all",
  loading: false,
  notice: ""
};

const elements = {
  refreshButton: document.querySelector("#refreshButton"),
  searchInput: document.querySelector("#searchInput"),
  topicFilter: document.querySelector("#topicFilter"),
  statusBox: document.querySelector("#statusBox"),
  newsList: document.querySelector("#newsList"),
  totalCount: document.querySelector("#totalCount"),
  lixiangCount: document.querySelector("#lixiangCount"),
  localCount: document.querySelector("#localCount"),
  updatedAt: document.querySelector("#updatedAt"),
  template: document.querySelector("#articleTemplate")
};

const topicMatchers = {
  lixiang: ["lixiang", "li auto", "лисян", "ли сян", "ideal"],
  local: ["алматы", "almaty", "казахстан", "kazakhstan", "кз"],
  charging: ["заряд", "charging", "электрозаряд", "станци"]
};

function articleText(article) {
  return `${article.title} ${article.summary} ${article.source}`.toLowerCase();
}

function matchesTopic(article, topic) {
  if (topic === "all") return true;
  const text = articleText(article);
  return topicMatchers[topic].some((term) => text.includes(term));
}

function tagsFor(article) {
  const text = articleText(article);
  const tags = [];

  if (topicMatchers.lixiang.some((term) => text.includes(term))) {
    tags.push({ label: "LiXiang", className: "is-primary" });
  }
  if (topicMatchers.local.some((term) => text.includes(term))) {
    tags.push({ label: "Локально", className: "is-local" });
  }
  if (topicMatchers.charging.some((term) => text.includes(term))) {
    tags.push({ label: "Зарядки", className: "is-charging" });
  }

  if (!tags.length) {
    tags.push({ label: "Авторынок", className: "" });
  }

  return tags;
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return new Intl.DateTimeFormat("ru-KZ", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function updateMetrics(payload) {
  const lixiang = state.articles.filter((article) => matchesTopic(article, "lixiang")).length;
  const local = state.articles.filter((article) => matchesTopic(article, "local")).length;

  elements.totalCount.textContent = String(state.articles.length);
  elements.lixiangCount.textContent = String(lixiang);
  elements.localCount.textContent = String(local);
  elements.updatedAt.textContent = payload?.updatedAt ? formatDate(payload.updatedAt) : "-";
}

function filteredArticles() {
  const query = state.query.trim().toLowerCase();

  return state.articles.filter((article) => {
    const text = articleText(article);
    const queryMatch = !query || text.includes(query);
    return queryMatch && matchesTopic(article, state.topic);
  });
}

function showStatus(message, type = "normal") {
  elements.statusBox.textContent = message;
  elements.statusBox.classList.toggle("is-warning", type === "warning");
  elements.statusBox.classList.toggle("is-hidden", !message);
}

function renderArticles() {
  const articles = filteredArticles();
  elements.newsList.innerHTML = "";

  if (!articles.length) {
    showStatus("По выбранным фильтрам ничего не найдено.", "warning");
    return;
  }

  showStatus(state.notice, state.notice ? "warning" : "normal");

  articles.forEach((article) => {
    const node = elements.template.content.firstElementChild.cloneNode(true);
    const title = node.querySelector("h2");
    const summary = node.querySelector("p");
    const source = node.querySelector(".source");
    const time = node.querySelector("time");
    const tags = node.querySelector(".tags");
    const link = node.querySelector("a");

    title.textContent = article.title || "Без заголовка";
    summary.textContent = article.summary || "Краткое описание недоступно.";
    source.textContent = article.source || "Источник";
    time.textContent = formatDate(article.publishedAt);
    time.dateTime = article.publishedAt || "";
    link.href = article.link;

    tagsFor(article).forEach((tag) => {
      const tagNode = document.createElement("span");
      tagNode.className = `tag ${tag.className}`.trim();
      tagNode.textContent = tag.label;
      tags.appendChild(tagNode);
    });

    elements.newsList.appendChild(node);
  });
}

async function fetchJson(url) {
  const response = await fetch(url);
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.errors?.[0] || "Не удалось загрузить новости");
  }

  return payload;
}

async function loadNews(force = false) {
  if (state.loading) return;

  state.loading = true;
  elements.refreshButton.disabled = true;
  state.notice = "";
  showStatus(force ? "Обновляю источники..." : "Загружаю свежую ленту...");

  try {
    const payload = await fetchJson(`/api/news${force ? "?refresh=1" : ""}`);
    state.articles = payload.articles || [];
    updateMetrics(payload);

    if (payload.errors?.length) {
      state.notice = `Часть источников временно недоступна: ${payload.errors.join("; ")}`;
    }

    renderArticles();
  } catch (serverError) {
    try {
      const payload = await fetchJson("./news-snapshot.json");
      state.articles = payload.articles || [];
      state.notice =
        "Открыта статическая версия для GitHub Pages: показан сохраненный снимок ленты. Для живого обновления запустите локальную версию.";
      updateMetrics(payload);
      renderArticles();
    } catch (snapshotError) {
      showStatus(
        `Не удалось получить новости. Проверьте интернет и повторите обновление. ${snapshotError.message || serverError.message}`,
        "warning"
      );
      state.articles = [];
      updateMetrics();
      renderArticles();
    }
  } finally {
    state.loading = false;
    elements.refreshButton.disabled = false;
  }
}

elements.refreshButton.addEventListener("click", () => loadNews(true));
elements.searchInput.addEventListener("input", (event) => {
  state.query = event.target.value;
  renderArticles();
});
elements.topicFilter.addEventListener("change", (event) => {
  state.topic = event.target.value;
  renderArticles();
});

loadNews();
