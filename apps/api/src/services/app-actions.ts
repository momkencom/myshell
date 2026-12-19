import type { AppActionDefinition } from "@myshell/contracts";

export const APP_ACTIONS: AppActionDefinition[] = [
  // --- GitHub ---
  {
    id: "github.repos.list",
    appId: "github",
    labelEn: "List Repositories",
    labelAr: "عرض المستودعات",
    descriptionEn: "Fetch the 20 most recently updated repositories visible to the connected token.",
    descriptionAr: "جلب أحدث 20 مستودعاً متاحاً للرمز المربوط.",
    risk: "read",
    method: "GET",
    defaultPath: "/user/repos?per_page=20&sort=updated",
    params: [],
  },
  {
    id: "github.issues.list",
    appId: "github",
    labelEn: "List Open Issues",
    labelAr: "عرض المشاكل المفتوحة",
    descriptionEn: "List open issues for a GitHub repository.",
    descriptionAr: "عرض المشاكل المفتوحة لمستودع GitHub.",
    risk: "read",
    method: "GET",
    defaultPath: "/repos/:owner/:repo/issues?state=open&per_page=20",
    params: [
      { key: "owner", labelEn: "Owner / Org", labelAr: "المالك / المنظمة", placeholder: "octocat", required: true },
      { key: "repo", labelEn: "Repository", labelAr: "المستودع", placeholder: "hello-world", required: true },
    ],
  },
  {
    id: "github.issues.create",
    appId: "github",
    labelEn: "Create Issue",
    labelAr: "إنشاء مشكلة جديدة",
    descriptionEn: "Open a new issue inside a GitHub repository.",
    descriptionAr: "فتح مشكلة جديدة داخل مستودع GitHub.",
    risk: "write",
    method: "POST",
    defaultPath: "/repos/:owner/:repo/issues",
    params: [
      { key: "owner", labelEn: "Owner / Org", labelAr: "المالك / المنظمة", placeholder: "octocat", required: true },
      { key: "repo", labelEn: "Repository", labelAr: "المستودع", placeholder: "hello-world", required: true },
      { key: "title", labelEn: "Issue Title", labelAr: "عنوان المشكلة", placeholder: "Investigate CPU spike", required: true },
      { key: "body", labelEn: "Description", labelAr: "التفاصيل", placeholder: "Details from device monitoring...", required: false, multiline: true },
    ],
  },
  {
    id: "github.pulls.list",
    appId: "github",
    labelEn: "List Pull Requests",
    labelAr: "عرض طلبات السحب",
    descriptionEn: "List open pull requests for a repository.",
    descriptionAr: "عرض طلبات السحب المفتوحة لمستودع.",
    risk: "read",
    method: "GET",
    defaultPath: "/repos/:owner/:repo/pulls?state=open&per_page=20",
    params: [
      { key: "owner", labelEn: "Owner / Org", labelAr: "المالك / المنظمة", placeholder: "octocat", required: true },
      { key: "repo", labelEn: "Repository", labelAr: "المستودع", placeholder: "hello-world", required: true },
    ],
  },
  {
    id: "github.workflows.list",
    appId: "github",
    labelEn: "List Workflow Runs",
    labelAr: "عرض تشغيلات Workflows",
    descriptionEn: "Inspect the latest 10 GitHub Actions workflow runs.",
    descriptionAr: "فحص آخر 10 تشغيلات لـ GitHub Actions.",
    risk: "read",
    method: "GET",
    defaultPath: "/repos/:owner/:repo/actions/runs?per_page=10",
    params: [
      { key: "owner", labelEn: "Owner / Org", labelAr: "المالك / المنظمة", placeholder: "octocat", required: true },
      { key: "repo", labelEn: "Repository", labelAr: "المستودع", placeholder: "hello-world", required: true },
    ],
  },

  // --- Coolify ---
  {
    id: "coolify.projects.list",
    appId: "coolify",
    labelEn: "List Projects",
    labelAr: "عرض المشاريع",
    descriptionEn: "List all projects configured in the connected Coolify instance.",
    descriptionAr: "عرض جميع المشاريع المهيأة في خادم Coolify المربوط.",
    risk: "read",
    method: "GET",
    defaultPath: "/api/v1/projects",
    params: [],
  },
  {
    id: "coolify.applications.list",
    appId: "coolify",
    labelEn: "List Applications",
    labelAr: "عرض التطبيقات",
    descriptionEn: "List deployed applications and their UUIDs/statuses in Coolify.",
    descriptionAr: "عرض التطبيقات المنشورة وحالتها ومعرفات UUID في Coolify.",
    risk: "read",
    method: "GET",
    defaultPath: "/api/v1/applications",
    params: [],
  },
  {
    id: "coolify.servers.list",
    appId: "coolify",
    labelEn: "List Servers",
    labelAr: "عرض الخوادم",
    descriptionEn: "Fetch all servers registered under Coolify.",
    descriptionAr: "جلب جميع الخوادم المسجلة ضمن Coolify.",
    risk: "read",
    method: "GET",
    defaultPath: "/api/v1/servers",
    params: [],
  },
  {
    id: "coolify.deployments.list",
    appId: "coolify",
    labelEn: "List Deployments",
    labelAr: "عرض عمليات النشر",
    descriptionEn: "View active and recent deployment records in Coolify.",
    descriptionAr: "عرض عمليات النشر النشطة والأخيرة في Coolify.",
    risk: "read",
    method: "GET",
    defaultPath: "/api/v1/deployments",
    params: [],
  },
  {
    id: "coolify.deploy.trigger",
    appId: "coolify",
    labelEn: "Trigger Deployment",
    labelAr: "بدء نشر جديد",
    descriptionEn: "Queue a deployment for a Coolify application by UUID.",
    descriptionAr: "إطلاق عملية نشر لتطبيق Coolify باستخدام UUID.",
    risk: "write",
    method: "POST",
    defaultPath: "/api/v1/deploy?uuid=:uuid&force=false",
    params: [
      { key: "uuid", labelEn: "Application UUID", labelAr: "معرف UUID للتطبيق", placeholder: "app-uuid-1234", required: true },
      { key: "force", labelEn: "Force Rebuild (true/false)", labelAr: "إعادة بناء إجبارية (true/false)", placeholder: "false", required: false },
    ],
  },

  // --- Docker Engine API ---
  {
    id: "docker.containers.list",
    appId: "docker",
    labelEn: "List Containers",
    labelAr: "عرض الحاويات",
    descriptionEn: "List all running and stopped containers from the Docker Engine API.",
    descriptionAr: "عرض جميع الحاويات الجارية والمتوقفة عبر Docker Engine API.",
    risk: "read",
    method: "GET",
    defaultPath: "/containers/json?all=true",
    params: [],
  },
  {
    id: "docker.images.list",
    appId: "docker",
    labelEn: "List Images",
    labelAr: "عرض الصور",
    descriptionEn: "Inspect Docker images cached on the host daemon.",
    descriptionAr: "فحص صور Docker المخزنة على الخادم.",
    risk: "read",
    method: "GET",
    defaultPath: "/images/json",
    params: [],
  },
  {
    id: "docker.container.logs",
    appId: "docker",
    labelEn: "Container Logs (tail 100)",
    labelAr: "سجلات الحاوية (آخر 100 سطر)",
    descriptionEn: "Read stdout/stderr tail logs for a container ID or name.",
    descriptionAr: "قراءة آخر 100 سطر من سجلات الحاوية.",
    risk: "read",
    method: "GET",
    defaultPath: "/containers/:id/logs?stdout=true&stderr=true&tail=100",
    params: [
      { key: "id", labelEn: "Container ID / Name", labelAr: "معرف أو اسم الحاوية", placeholder: "nginx-proxy", required: true },
    ],
  },
  {
    id: "docker.container.restart",
    appId: "docker",
    labelEn: "Restart Container",
    labelAr: "إعادة تشغيل الحاوية",
    descriptionEn: "Gracefully restart a Docker container via the Engine API.",
    descriptionAr: "إعادة تشغيل حاوية Docker عبر Engine API.",
    risk: "write",
    method: "POST",
    defaultPath: "/containers/:id/restart",
    params: [
      { key: "id", labelEn: "Container ID / Name", labelAr: "معرف أو اسم الحاوية", placeholder: "nginx-proxy", required: true },
    ],
  },
  {
    id: "docker.container.start",
    appId: "docker",
    labelEn: "Start Container",
    labelAr: "تشغيل الحاوية",
    descriptionEn: "Start a stopped Docker container.",
    descriptionAr: "تشغيل حاوية Docker متوقفة.",
    risk: "write",
    method: "POST",
    defaultPath: "/containers/:id/start",
    params: [
      { key: "id", labelEn: "Container ID / Name", labelAr: "معرف أو اسم الحاوية", placeholder: "nginx-proxy", required: true },
    ],
  },
  {
    id: "docker.container.stop",
    appId: "docker",
    labelEn: "Stop Container",
    labelAr: "إيقاف الحاوية",
    descriptionEn: "Stop a running Docker container.",
    descriptionAr: "إيقاف حاوية Docker جارية.",
    risk: "write",
    method: "POST",
    defaultPath: "/containers/:id/stop",
    params: [
      { key: "id", labelEn: "Container ID / Name", labelAr: "معرف أو اسم الحاوية", placeholder: "nginx-proxy", required: true },
    ],
  },
];

export function getAppActions(appId: string): AppActionDefinition[] {
  return APP_ACTIONS.filter((action) => action.appId === appId);
}

export function findAppAction(appId: string, actionId: string): AppActionDefinition | undefined {
  return APP_ACTIONS.find((action) => action.appId === appId && action.id === actionId);
}

function validateSafeSegment(value: string, label: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = value.trim();
  if (!trimmed) return { ok: false, error: `missing-param:${label}` };
  if (trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\") || /[\r\n\0?#]/.test(trimmed)) {
    return { ok: false, error: `invalid-param:${label}` };
  }
  if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(trimmed)) {
    return { ok: false, error: `invalid-param:${label}` };
  }
  return { ok: true, value: encodeURIComponent(trimmed) };
}

export type BuiltProviderActionRequest =
  | {
      ok: true;
      action: AppActionDefinition;
      method: AppActionDefinition["method"];
      path: string;
      headers: Record<string, string>;
      body?: Record<string, unknown>;
    }
  | { ok: false; error: string };

/** Build a strictly validated HTTP request payload for a registered provider action. */
export function buildProviderActionRequest(
  appId: string,
  actionId: string,
  rawParams: Record<string, unknown> = {},
): BuiltProviderActionRequest {
  const action = findAppAction(appId, actionId);
  if (!action) {
    return { ok: false, error: "app-action-not-found" };
  }

  const headers: Record<string, string> = {
    Accept: appId === "github" ? "application/vnd.github+json" : "application/json",
    ...(appId === "github" ? { "X-GitHub-Api-Version": "2022-11-28" } : {}),
  };

  const getStr = (key: string) =>
    typeof rawParams[key] === "string" ? (rawParams[key] as string).trim() : "";

  switch (action.id) {
    case "github.repos.list":
    case "coolify.projects.list":
    case "coolify.applications.list":
    case "coolify.servers.list":
    case "coolify.deployments.list":
    case "docker.containers.list":
    case "docker.images.list":
      return { ok: true, action, method: action.method, path: action.defaultPath, headers };

    case "github.issues.list":
    case "github.pulls.list":
    case "github.workflows.list": {
      const owner = validateSafeSegment(getStr("owner"), "owner");
      if (!owner.ok) return owner;
      const repo = validateSafeSegment(getStr("repo"), "repo");
      if (!repo.ok) return repo;
      const suffix =
        action.id === "github.issues.list"
          ? `issues?state=open&per_page=20`
          : action.id === "github.pulls.list"
            ? `pulls?state=open&per_page=20`
            : `actions/runs?per_page=10`;
      return {
        ok: true,
        action,
        method: "GET",
        path: `/repos/${owner.value}/${repo.value}/${suffix}`,
        headers,
      };
    }

    case "github.issues.create": {
      const owner = validateSafeSegment(getStr("owner"), "owner");
      if (!owner.ok) return owner;
      const repo = validateSafeSegment(getStr("repo"), "repo");
      if (!repo.ok) return repo;
      const title = getStr("title");
      if (!title || title.length > 256 || /\0/.test(title)) {
        return { ok: false, error: "invalid-param:title" };
      }
      const bodyText = getStr("body");
      if (bodyText.length > 16_000 || /\0/.test(bodyText)) {
        return { ok: false, error: "invalid-param:body" };
      }
      return {
        ok: true,
        action,
        method: "POST",
        path: `/repos/${owner.value}/${repo.value}/issues`,
        headers,
        body: {
          title,
          ...(bodyText ? { body: bodyText } : {}),
        },
      };
    }

    case "coolify.deploy.trigger": {
      const uuid = validateSafeSegment(getStr("uuid"), "uuid");
      if (!uuid.ok) return uuid;
      const forceRaw = getStr("force").toLowerCase();
      const force = forceRaw === "true" || forceRaw === "1" ? "true" : "false";
      return {
        ok: true,
        action,
        method: "POST",
        path: `/api/v1/deploy?uuid=${uuid.value}&force=${force}`,
        headers,
      };
    }

    case "docker.container.logs": {
      const id = validateSafeSegment(getStr("id"), "id");
      if (!id.ok) return id;
      return {
        ok: true,
        action,
        method: "GET",
        path: `/containers/${id.value}/logs?stdout=true&stderr=true&tail=100`,
        headers,
      };
    }

    case "docker.container.restart":
    case "docker.container.start":
    case "docker.container.stop": {
      const id = validateSafeSegment(getStr("id"), "id");
      if (!id.ok) return id;
      const op = action.id.split(".").pop();
      return {
        ok: true,
        action,
        method: "POST",
        path: `/containers/${id.value}/${op}`,
        headers,
      };
    }

    default:
      return { ok: false, error: "app-action-not-found" };
  }
}
