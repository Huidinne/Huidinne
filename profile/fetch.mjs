// Reads public GitHub data and saves it to profile/data/github.json.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const DAY = 86_400_000;
const nextDay = (date) => new Date(Date.parse(date) + DAY).toISOString().slice(0, 10);

/** days: [{date, count}] oldest first, one entry per day. */
export function streaks(days) {
  const runs = [];
  let run = null;
  for (const { date, count } of days) {
    if (count === 0) {
      run = null;
    } else if (run && nextDay(run.end) === date) {
      run.end = date;
      run.length++;
    } else {
      run = { start: date, end: date, length: 1 };
      runs.push(run);
    }
  }
  const none = { start: null, end: null, length: 0 };
  const longest = runs.reduce((best, r) => (r.length > best.length ? r : best), none);
  // Today may simply not have a contribution yet, so a run ending yesterday is still alive.
  const alive = days.slice(-2).map((d) => d.date);
  const last = runs.at(-1);
  return { longest, current: last && alive.includes(last.end) ? last : none };
}

/** Whole percentages that add up to exactly 100 (largest remainder). */
export function languageShares(repos, top = 7) {
  const totals = new Map();
  for (const repo of repos) {
    for (const { size, node } of repo.languages.edges) {
      const entry = totals.get(node.name) ?? { name: node.name, color: node.color, size: 0 };
      entry.size += size;
      totals.set(node.name, entry);
    }
  }
  const all = [...totals.values()].sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
  const sum = all.reduce((n, l) => n + l.size, 0);
  if (sum === 0) return [];
  const shown = all.slice(0, top);
  const rest = all.slice(top).reduce((n, l) => n + l.size, 0);
  if (rest > 0) shown.push({ name: "Other", color: null, size: rest });
  const out = shown.map((l) => {
    const exact = (l.size / sum) * 100;
    return { ...l, percent: Math.floor(exact), left: exact % 1 };
  });
  let missing = 100 - out.reduce((n, l) => n + l.percent, 0);
  for (const l of [...out].sort((a, b) => b.left - a.left)) {
    if (missing-- <= 0) break;
    l.percent++;
  }
  return out.filter((l) => l.percent > 0).map(({ left, ...l }) => l);
}

async function graphql(token, query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "user-agent": "profile-cards" },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub API answered ${res.status}`);
  const body = await res.json();
  if (body.errors) throw new Error(body.errors.map((e) => e.message).join("; "));
  return body.data;
}

const PROFILE = `query($login: String!) {
  user(login: $login) {
    createdAt
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      contributionYears
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
  }
}`;

const REPOS = `query($login: String!, $after: String) {
  user(login: $login) {
    repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        stargazerCount
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } }
      }
    }
  }
}`;

const LEVELS = ["NONE", "FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE"];

export async function collect(login, ask) {
  const { user } = await ask(PROFILE, { login });
  if (!user) throw new Error(`No GitHub user called ${login}`);

  const repos = [];
  let page;
  do {
    page = (await ask(REPOS, { login, after: page?.pageInfo.endCursor ?? null })).user.repositories;
    repos.push(...page.nodes);
  } while (page.pageInfo.hasNextPage);

  // One contributionsCollection covers a year at most, so all-time commits are summed year by year.
  const { contributionYears, contributionCalendar } = user.contributionsCollection;
  let commits = 0;
  if (contributionYears.length > 0) {
    const fields = contributionYears.map(
      (y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") { totalCommitContributions }`,
    );
    const years = (await ask(`query($login: String!) { user(login: $login) { ${fields.join("\n")} } }`, { login })).user;
    commits = Object.values(years).reduce((n, y) => n + y.totalCommitContributions, 0);
  }

  const days = contributionCalendar.weeks.flatMap((w) =>
    w.contributionDays.map((d) => ({
      date: d.date,
      count: d.contributionCount,
      level: LEVELS.indexOf(d.contributionLevel),
    })),
  );

  return {
    login,
    createdAt: user.createdAt,
    stats: {
      commits,
      pullRequests: user.pullRequests.totalCount,
      issues: user.issues.totalCount,
      stars: repos.reduce((n, r) => n + r.stargazerCount, 0),
      repos: page.totalCount,
      followers: user.followers.totalCount,
    },
    languages: languageShares(repos),
    calendar: { total: contributionCalendar.totalContributions, days, ...streaks(days) },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    console.log("No GITHUB_TOKEN, so nothing was fetched. The cards will use sample data.");
  } else {
    const config = JSON.parse(await readFile(new URL("./config.json", import.meta.url), "utf8"));
    const data = await collect(config.username, (query, variables) => graphql(token, query, variables));
    await mkdir(new URL("./data/", import.meta.url), { recursive: true });
    await writeFile(new URL("./data/github.json", import.meta.url), JSON.stringify(data, null, 2));
    console.log(`Saved data for ${config.username}: ${data.calendar.total} contributions, ${data.stats.repos} repos.`);
  }
}
