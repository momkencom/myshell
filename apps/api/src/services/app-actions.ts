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

  // --- GitLab ---
  {
    id: "gitlab.projects.list",
    appId: "gitlab",
    labelEn: "List Projects",
    labelAr: "عرض المشاريع",
    descriptionEn: "Fetch up to 20 member projects visible to the connected GitLab token.",
    descriptionAr: "جلب ما يصل إلى 20 مشروعاً متاحاً لرمز GitLab المربوط.",
    risk: "read",
    method: "GET",
    defaultPath: "/projects?membership=true&per_page=20&order_by=last_activity_at",
    params: [],
  },
  {
    id: "gitlab.issues.list",
    appId: "gitlab",
    labelEn: "List Open Issues",
    labelAr: "عرض المشاكل المفتوحة",
    descriptionEn: "List open issues inside a GitLab project by numeric ID.",
    descriptionAr: "عرض المشاكل المفتوحة لمشروع GitLab باستخدام المعرف الرقمي.",
    risk: "read",
    method: "GET",
    defaultPath: "/projects/:projectId/issues?state=opened&per_page=20",
    params: [
      { key: "projectId", labelEn: "Project ID", labelAr: "معرف المشروع", placeholder: "123456", required: true },
    ],
  },
  {
    id: "gitlab.merge_requests.list",
    appId: "gitlab",
    labelEn: "List Merge Requests",
    labelAr: "عرض طلبات الدمج",
    descriptionEn: "Fetch open merge requests for a GitLab project.",
    descriptionAr: "جلب طلبات الدمج المفتوحة لمشروع GitLab.",
    risk: "read",
    method: "GET",
    defaultPath: "/projects/:projectId/merge_requests?state=opened&per_page=20",
    params: [
      { key: "projectId", labelEn: "Project ID", labelAr: "معرف المشروع", placeholder: "123456", required: true },
    ],
  },
  {
    id: "gitlab.pipelines.list",
    appId: "gitlab",
    labelEn: "List CI Pipelines",
    labelAr: "عرض خطوط CI",
    descriptionEn: "Inspect the latest 10 CI/CD pipelines for a GitLab project.",
    descriptionAr: "فحص آخر 10 خطوط CI/CD لمشروع GitLab.",
    risk: "read",
    method: "GET",
    defaultPath: "/projects/:projectId/pipelines?per_page=10",
    params: [
      { key: "projectId", labelEn: "Project ID", labelAr: "معرف المشروع", placeholder: "123456", required: true },
    ],
  },

  // --- Slack ---
  {
    id: "slack.auth.test",
    appId: "slack",
    labelEn: "Verify Workspace Identity",
    labelAr: "التحقق من هوية مساحة العمل",
    descriptionEn: "Check the connected Slack bot or user token and workspace metadata.",
    descriptionAr: "فحص رمز Slack المربوط وعرض بيانات مساحة العمل.",
    risk: "read",
    method: "POST",
    defaultPath: "/auth.test",
    params: [],
  },
  {
    id: "slack.channels.list",
    appId: "slack",
    labelEn: "List Channels",
    labelAr: "عرض القنوات",
    descriptionEn: "List public channels available to the connected Slack token.",
    descriptionAr: "عرض القنوات العامة المتاحة لرمز Slack المربوط.",
    risk: "read",
    method: "GET",
    defaultPath: "/conversations.list?types=public_channel&limit=50",
    params: [],
  },
  {
    id: "slack.chat.post",
    appId: "slack",
    labelEn: "Post Message",
    labelAr: "إرسال رسالة",
    descriptionEn: "Post a message into a Slack channel ID.",
    descriptionAr: "إرسال رسالة إلى معرف قناة Slack.",
    risk: "write",
    method: "POST",
    defaultPath: "/chat.postMessage",
    params: [
      { key: "channel", labelEn: "Channel ID", labelAr: "معرف القناة", placeholder: "C0123456789", required: true },
      { key: "text", labelEn: "Message Text", labelAr: "نص الرسالة", placeholder: "Deployment succeeded on prod-01.", required: true, multiline: true },
    ],
  },

  // --- Linear (GraphQL) ---
  {
    id: "linear.viewer.get",
    appId: "linear",
    labelEn: "Get Viewer Profile",
    labelAr: "عرض ملف المستخدم",
    descriptionEn: "Query the authenticated Linear account identity via GraphQL.",
    descriptionAr: "استعلام هوية حساب Linear المربوط عبر GraphQL.",
    risk: "read",
    method: "POST",
    defaultPath: "/graphql",
    params: [],
  },
  {
    id: "linear.teams.list",
    appId: "linear",
    labelEn: "List Teams",
    labelAr: "عرض الفرق",
    descriptionEn: "Fetch workspace teams and keys from Linear.",
    descriptionAr: "جلب الفرق ومفاتيحها من مساحة عمل Linear.",
    risk: "read",
    method: "POST",
    defaultPath: "/graphql",
    params: [],
  },
  {
    id: "linear.issues.list",
    appId: "linear",
    labelEn: "List Recent Issues",
    labelAr: "عرض المهام الحديثة",
    descriptionEn: "Fetch the 20 most recently updated issues in Linear.",
    descriptionAr: "جلب أحدث 20 مهمة محدثة في Linear.",
    risk: "read",
    method: "POST",
    defaultPath: "/graphql",
    params: [],
  },

  // --- Notion ---
  {
    id: "notion.users.me",
    appId: "notion",
    labelEn: "Get Integration Bot",
    labelAr: "عرض بيانات التكامل",
    descriptionEn: "Inspect the authenticated Notion integration bot user.",
    descriptionAr: "فحص بيانات بوت التكامل المربوط في Notion.",
    risk: "read",
    method: "GET",
    defaultPath: "/v1/users/me",
    params: [],
  },
  {
    id: "notion.search",
    appId: "notion",
    labelEn: "Search Workspace",
    labelAr: "بحث في مساحة العمل",
    descriptionEn: "Search pages and databases shared with the Notion integration.",
    descriptionAr: "البحث في الصفحات وقواعد البيانات المشاركة مع تكامل Notion.",
    risk: "read",
    method: "POST",
    defaultPath: "/v1/search",
    params: [
      { key: "query", labelEn: "Search Query", labelAr: "عبارة البحث", placeholder: "Runbook", required: false },
    ],
  },
  {
    id: "notion.page.get",
    appId: "notion",
    labelEn: "Get Page Metadata",
    labelAr: "جلب بيانات الصفحة",
    descriptionEn: "Retrieve metadata and properties for a Notion page UUID.",
    descriptionAr: "جلب خصائص وبيانات صفحة Notion باستخدام UUID.",
    risk: "read",
    method: "GET",
    defaultPath: "/v1/pages/:pageId",
    params: [
      { key: "pageId", labelEn: "Page ID / UUID", labelAr: "معرف الصفحة UUID", placeholder: "123e4567-e89b-12d3-a456-426614174000", required: true },
    ],
  },

  // --- Vercel ---
  {
    id: "vercel.user.get",
    appId: "vercel",
    labelEn: "Get Authenticated User",
    labelAr: "عرض المستخدم الموثق",
    descriptionEn: "Fetch the authenticated Vercel user profile.",
    descriptionAr: "جلب بيانات المستخدم الموثق في Vercel.",
    risk: "read",
    method: "GET",
    defaultPath: "/v2/user",
    params: [],
  },
  {
    id: "vercel.projects.list",
    appId: "vercel",
    labelEn: "List Projects",
    labelAr: "عرض المشاريع",
    descriptionEn: "List up to 20 projects in the connected Vercel scope.",
    descriptionAr: "عرض ما يصل إلى 20 مشروعاً في نطاق Vercel المربوط.",
    risk: "read",
    method: "GET",
    defaultPath: "/v9/projects?limit=20",
    params: [],
  },
  {
    id: "vercel.deployments.list",
    appId: "vercel",
    labelEn: "List Deployments",
    labelAr: "عرض عمليات النشر",
    descriptionEn: "Fetch the latest 20 deployments from Vercel.",
    descriptionAr: "جلب أحدث 20 عملية نشر من Vercel.",
    risk: "read",
    method: "GET",
    defaultPath: "/v6/deployments?limit=20",
    params: [],
  },

  // --- Cloudflare ---
  {
    id: "cloudflare.user.tokens.verify",
    appId: "cloudflare",
    labelEn: "Verify API Token",
    labelAr: "التحقق من رمز API",
    descriptionEn: "Validate the connected Cloudflare API token status.",
    descriptionAr: "التحقق من صلاحية وحالة رمز Cloudflare API المربوط.",
    risk: "read",
    method: "GET",
    defaultPath: "/user/tokens/verify",
    params: [],
  },
  {
    id: "cloudflare.zones.list",
    appId: "cloudflare",
    labelEn: "List DNS Zones",
    labelAr: "عرض مناطق DNS",
    descriptionEn: "List domains and DNS zones managed under Cloudflare.",
    descriptionAr: "عرض النطاقات ومناطق DNS المدارة عبر Cloudflare.",
    risk: "read",
    method: "GET",
    defaultPath: "/zones?per_page=20",
    params: [],
  },
  {
    id: "cloudflare.dns.list",
    appId: "cloudflare",
    labelEn: "List DNS Records",
    labelAr: "عرض سجلات DNS",
    descriptionEn: "List DNS records inside a Cloudflare Zone ID.",
    descriptionAr: "عرض سجلات DNS داخل معرف منطقة Cloudflare.",
    risk: "read",
    method: "GET",
    defaultPath: "/zones/:zoneId/dns_records?per_page=50",
    params: [
      { key: "zoneId", labelEn: "Zone ID", labelAr: "معرف المنطقة Zone ID", placeholder: "023e105f4ecef8ad9ca31a8372d0c353", required: true },
    ],
  },

  // --- Sentry ---
  {
    id: "sentry.orgs.list",
    appId: "sentry",
    labelEn: "List Organizations",
    labelAr: "عرض المنظمات",
    descriptionEn: "List Sentry organizations accessible to the connected auth token.",
    descriptionAr: "عرض منظمات Sentry المتاحة لرمز المصادقة المربوط.",
    risk: "read",
    method: "GET",
    defaultPath: "/organizations/",
    params: [],
  },
  {
    id: "sentry.projects.list",
    appId: "sentry",
    labelEn: "List Projects",
    labelAr: "عرض المشاريع",
    descriptionEn: "List Sentry projects inside an organization slug.",
    descriptionAr: "عرض مشاريع Sentry داخل معرف المنظمة.",
    risk: "read",
    method: "GET",
    defaultPath: "/organizations/:org/projects/",
    params: [
      { key: "org", labelEn: "Organization Slug", labelAr: "معرف المنظمة", placeholder: "acme-corp", required: true },
    ],
  },
  {
    id: "sentry.issues.list",
    appId: "sentry",
    labelEn: "List Unresolved Issues",
    labelAr: "عرض الأخطاء غير المحلولة",
    descriptionEn: "List the 25 latest unresolved runtime issues for a Sentry project.",
    descriptionAr: "عرض أحدث 25 خطأً غير محلول لمشروع Sentry.",
    risk: "read",
    method: "GET",
    defaultPath: "/projects/:org/:project/issues/?query=is%3Aunresolved&limit=25",
    params: [
      { key: "org", labelEn: "Organization Slug", labelAr: "معرف المنظمة", placeholder: "acme-corp", required: true },
      { key: "project", labelEn: "Project Slug", labelAr: "معرف المشروع", placeholder: "web-app", required: true },
    ],
  },

  // --- Discord ---
  {
    id: "discord.users.me",
    appId: "discord",
    labelEn: "Get Bot / User Identity",
    labelAr: "عرض هوية البوت أو المستخدم",
    descriptionEn: "Fetch the authenticated Discord account or bot profile.",
    descriptionAr: "جلب بيانات حساب أو بوت Discord المربوط.",
    risk: "read",
    method: "GET",
    defaultPath: "/users/@me",
    params: [],
  },
  {
    id: "discord.guilds.list",
    appId: "discord",
    labelEn: "List Servers (Guilds)",
    labelAr: "عرض الخوادم (Guilds)",
    descriptionEn: "List Discord servers visible to the connected token.",
    descriptionAr: "عرض خوادم Discord المتاحة للرمز المربوط.",
    risk: "read",
    method: "GET",
    defaultPath: "/users/@me/guilds",
    params: [],
  },
  {
    id: "discord.guild.channels.list",
    appId: "discord",
    labelEn: "List Server Channels",
    labelAr: "عرض قنوات الخادم",
    descriptionEn: "List channels inside a Discord server by Guild ID.",
    descriptionAr: "عرض قنوات خادم Discord باستخدام معرف الخادم.",
    risk: "read",
    method: "GET",
    defaultPath: "/guilds/:guildId/channels",
    params: [
      { key: "guildId", labelEn: "Guild (Server) ID", labelAr: "معرف الخادم (Guild ID)", placeholder: "123456789012345678", required: true },
    ],
  },
  {
    id: "discord.channel.message.create",
    appId: "discord",
    labelEn: "Send Channel Message",
    labelAr: "إرسال رسالة لقناة",
    descriptionEn: "Send a notification message to a Discord channel ID (requires bot token).",
    descriptionAr: "إرسال رسالة تنبيه إلى معرف قناة Discord.",
    risk: "write",
    method: "POST",
    defaultPath: "/channels/:channelId/messages",
    params: [
      { key: "channelId", labelEn: "Channel ID", labelAr: "معرف القناة", placeholder: "123456789012345678", required: true },
      { key: "content", labelEn: "Message Content", labelAr: "محتوى الرسالة", placeholder: "Service alert from MyShell", required: true, multiline: true },
    ],
  },

  // --- Grafana ---
  {
    id: "grafana.health.get",
    appId: "grafana",
    labelEn: "Check Health Status",
    labelAr: "فحص حالة Grafana",
    descriptionEn: "Query Grafana instance health, version, and database connectivity.",
    descriptionAr: "فحص صحة وإصدار خادم Grafana.",
    risk: "read",
    method: "GET",
    defaultPath: "/api/health",
    params: [],
  },
  {
    id: "grafana.dashboards.search",
    appId: "grafana",
    labelEn: "Search Dashboards",
    labelAr: "البحث في لوحات المراقبة",
    descriptionEn: "Search Grafana dashboards matching an optional keyword.",
    descriptionAr: "البحث في لوحات مراقبة Grafana بكلمة اختيارية.",
    risk: "read",
    method: "GET",
    defaultPath: "/api/search?type=dash-db&limit=25",
    params: [
      { key: "query", labelEn: "Search Query", labelAr: "كلمة البحث", placeholder: "node-exporter", required: false },
    ],
  },
  {
    id: "grafana.alerts.list",
    appId: "grafana",
    labelEn: "List Alert Rules",
    labelAr: "عرض قواعد التنبيه",
    descriptionEn: "Inspect Grafana ruler or provisioned alert rules.",
    descriptionAr: "فحص قواعد التنبيه المهيأة في Grafana.",
    risk: "read",
    method: "GET",
    defaultPath: "/api/v1/provisioning/alert-rules",
    params: [],
  },

  // --- PostgreSQL Gateway (PostgREST) ---
  {
    id: "postgres.schema.get",
    appId: "postgres",
    labelEn: "Inspect OpenAPI Schema",
    labelAr: "فحص مخطط قاعدة البيانات",
    descriptionEn: "Read exposed tables, views, and RPC endpoints from a PostgREST gateway.",
    descriptionAr: "قراءة الجداول والعروض المتاحة من بوابة PostgREST.",
    risk: "read",
    method: "GET",
    defaultPath: "/",
    params: [],
  },
  {
    id: "postgres.table.select",
    appId: "postgres",
    labelEn: "Preview Table Rows",
    labelAr: "معاينة صفوف جدول",
    descriptionEn: "Fetch up to 25 rows from a validated PostgreSQL table or view name.",
    descriptionAr: "جلب ما يصل إلى 25 صفاً من جدول أو عرض PostgreSQL.",
    risk: "read",
    method: "GET",
    defaultPath: "/:table?limit=25",
    params: [
      { key: "table", labelEn: "Table or View Name", labelAr: "اسم الجدول أو العرض", placeholder: "deployments", required: true },
    ],
  },

  // --- Generic REST API ---
  {
    id: "generic-rest.get",
    appId: "generic-rest",
    labelEn: "GET Endpoint",
    labelAr: "طلب GET",
    descriptionEn: "Perform a read-only GET request against a relative API path.",
    descriptionAr: "تنفيذ طلب GET للقراءة فقط على مسار API نسبي.",
    risk: "read",
    method: "GET",
    defaultPath: "/:path",
    params: [
      { key: "path", labelEn: "Relative Path", labelAr: "المسار النسبي", placeholder: "/status", required: true },
    ],
  },
  {
    id: "generic-rest.post",
    appId: "generic-rest",
    labelEn: "POST Endpoint",
    labelAr: "طلب POST",
    descriptionEn: "Send a JSON payload via POST to a validated relative API path.",
    descriptionAr: "إرسال حمولة JSON عبر POST إلى مسار API نسبي.",
    risk: "write",
    method: "POST",
    defaultPath: "/:path",
    params: [
      { key: "path", labelEn: "Relative Path", labelAr: "المسار النسبي", placeholder: "/hooks/notify", required: true },
      { key: "payload", labelEn: "JSON Payload", labelAr: "بيانات JSON", placeholder: "{\"event\":\"ping\"}", required: false, multiline: true },
    ],
  },

  // --- Custom MCP Server ---
  {
    id: "generic-mcp.tools.list",
    appId: "generic-mcp",
    labelEn: "List MCP Tools",
    labelAr: "عرض أدوات MCP",
    descriptionEn: "Send a JSON-RPC tools/list request to the configured MCP server.",
    descriptionAr: "إرسال طلب tools/list إلى خادم MCP المهيأ.",
    risk: "read",
    method: "POST",
    defaultPath: "/mcp",
    params: [],
  },
  {
    id: "generic-mcp.tools.call",
    appId: "generic-mcp",
    labelEn: "Call MCP Tool",
    labelAr: "تشغيل أداة MCP",
    descriptionEn: "Invoke a tool by name on the configured MCP server via JSON-RPC.",
    descriptionAr: "استدعاء أداة بالاسم على خادم MCP المهيأ.",
    risk: "write",
    method: "POST",
    defaultPath: "/mcp",
    params: [
      { key: "toolName", labelEn: "Tool Name", labelAr: "اسم الأداة", placeholder: "status_check", required: true },
      { key: "arguments", labelEn: "Arguments (JSON)", labelAr: "المعاملات (JSON)", placeholder: "{}", required: false, multiline: true },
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
      mcpToolName?: string;
      mcpInputSchema?: Record<string, unknown>;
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
    ...(appId === "notion" ? { "Notion-Version": "2022-06-28" } : {}),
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
    case "gitlab.projects.list":
    case "slack.auth.test":
    case "slack.channels.list":
    case "notion.users.me":
    case "vercel.user.get":
    case "vercel.projects.list":
    case "vercel.deployments.list":
    case "cloudflare.user.tokens.verify":
    case "cloudflare.zones.list":
    case "sentry.orgs.list":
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

    case "gitlab.issues.list":
    case "gitlab.merge_requests.list":
    case "gitlab.pipelines.list": {
      const projectId = validateSafeSegment(getStr("projectId"), "projectId");
      if (!projectId.ok) return projectId;
      const suffix =
        action.id === "gitlab.issues.list"
          ? "issues?state=opened&per_page=20"
          : action.id === "gitlab.merge_requests.list"
            ? "merge_requests?state=opened&per_page=20"
            : "pipelines?per_page=10";
      return {
        ok: true,
        action,
        method: "GET",
        path: `/projects/${projectId.value}/${suffix}`,
        headers,
      };
    }

    case "slack.chat.post": {
      const channel = validateSafeSegment(getStr("channel"), "channel");
      if (!channel.ok) return channel;
      const text = getStr("text");
      if (!text) return { ok: false, error: "missing-param:text" };
      if (text.length > 4000 || /\0/.test(text)) {
        return { ok: false, error: "invalid-param:text" };
      }
      return {
        ok: true,
        action,
        method: "POST",
        path: "/chat.postMessage",
        headers,
        body: {
          channel: decodeURIComponent(channel.value),
          text,
        },
      };
    }

    case "linear.viewer.get":
      return {
        ok: true,
        action,
        method: "POST",
        path: "/graphql",
        headers,
        body: { query: "{ viewer { id name email } }" },
      };

    case "linear.teams.list":
      return {
        ok: true,
        action,
        method: "POST",
        path: "/graphql",
        headers,
        body: { query: "{ teams(first: 25) { nodes { id key name } } }" },
      };

    case "linear.issues.list":
      return {
        ok: true,
        action,
        method: "POST",
        path: "/graphql",
        headers,
        body: {
          query:
            "{ issues(first: 20, orderBy: updatedAt) { nodes { id identifier title state { name } priority updatedAt } } }",
        },
      };

    case "notion.search": {
      const query = getStr("query");
      if (query.length > 256 || /\0/.test(query)) {
        return { ok: false, error: "invalid-param:query" };
      }
      return {
        ok: true,
        action,
        method: "POST",
        path: "/v1/search",
        headers,
        body: {
          page_size: 20,
          ...(query ? { query } : {}),
        },
      };
    }

    case "notion.page.get": {
      const pageId = validateSafeSegment(getStr("pageId"), "pageId");
      if (!pageId.ok) return pageId;
      return {
        ok: true,
        action,
        method: "GET",
        path: `/v1/pages/${pageId.value}`,
        headers,
      };
    }

    case "cloudflare.dns.list": {
      const zoneId = validateSafeSegment(getStr("zoneId"), "zoneId");
      if (!zoneId.ok) return zoneId;
      return {
        ok: true,
        action,
        method: "GET",
        path: `/zones/${zoneId.value}/dns_records?per_page=50`,
        headers,
      };
    }

    case "sentry.projects.list": {
      const org = validateSafeSegment(getStr("org"), "org");
      if (!org.ok) return org;
      return {
        ok: true,
        action,
        method: "GET",
        path: `/organizations/${org.value}/projects/`,
        headers,
      };
    }

    case "sentry.issues.list": {
      const org = validateSafeSegment(getStr("org"), "org");
      if (!org.ok) return org;
      const project = validateSafeSegment(getStr("project"), "project");
      if (!project.ok) return project;
      return {
        ok: true,
        action,
        method: "GET",
        path: `/projects/${org.value}/${project.value}/issues/?query=is%3Aunresolved&limit=25`,
        headers,
      };
    }

    case "discord.users.me":
    case "discord.guilds.list":
    case "grafana.health.get":
    case "grafana.alerts.list":
    case "postgres.schema.get":
      return { ok: true, action, method: "GET", path: action.defaultPath, headers };

    case "discord.guild.channels.list": {
      const guildId = validateSafeSegment(getStr("guildId"), "guildId");
      if (!guildId.ok) return guildId;
      return {
        ok: true,
        action,
        method: "GET",
        path: `/guilds/${guildId.value}/channels`,
        headers,
      };
    }

    case "discord.channel.message.create": {
      const channelId = validateSafeSegment(getStr("channelId"), "channelId");
      if (!channelId.ok) return channelId;
      const content = getStr("content");
      if (!content) return { ok: false, error: "missing-param:content" };
      if (content.length > 2000 || /\0/.test(content)) {
        return { ok: false, error: "invalid-param:content" };
      }
      return {
        ok: true,
        action,
        method: "POST",
        path: `/channels/${channelId.value}/messages`,
        headers,
        body: { content },
      };
    }

    case "grafana.dashboards.search": {
      const query = getStr("query");
      if (query.length > 128 || /[\r\n\0]/.test(query)) {
        return { ok: false, error: "invalid-param:query" };
      }
      const qParam = query ? `&query=${encodeURIComponent(query)}` : "";
      return {
        ok: true,
        action,
        method: "GET",
        path: `/api/search?type=dash-db&limit=25${qParam}`,
        headers,
      };
    }

    case "postgres.table.select": {
      const table = validateSafeSegment(getStr("table"), "table");
      if (!table.ok) return table;
      return {
        ok: true,
        action,
        method: "GET",
        path: `/${table.value}?limit=25`,
        headers,
      };
    }

    case "generic-rest.get":
    case "generic-rest.post": {
      const rawPath = getStr("path");
      if (!rawPath) return { ok: false, error: "missing-param:path" };
      const normalized = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
      if (
        normalized.includes("..") ||
        normalized.includes("\\") ||
        normalized.includes("://") ||
        /[\r\n\0]/.test(normalized) ||
        normalized.length > 256
      ) {
        return { ok: false, error: "invalid-param:path" };
      }
      if (action.id === "generic-rest.get") {
        return { ok: true, action, method: "GET", path: normalized, headers };
      }
      const payloadRaw = getStr("payload");
      let parsedBody: Record<string, unknown> = {};
      if (payloadRaw) {
        try {
          const parsed = JSON.parse(payloadRaw) as unknown;
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return { ok: false, error: "invalid-param:payload" };
          }
          parsedBody = parsed as Record<string, unknown>;
        } catch {
          return { ok: false, error: "invalid-param:payload" };
        }
      }
      return { ok: true, action, method: "POST", path: normalized, headers, body: parsedBody };
    }

    case "generic-mcp.tools.list":
      return {
        ok: true,
        action,
        method: "POST",
        path: "",
        headers,
        body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      };

    case "generic-mcp.tools.call": {
      const toolName = getStr("toolName");
      if (!toolName || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(toolName)) {
        return { ok: false, error: "invalid-param:toolName" };
      }
      const argsRaw = getStr("arguments");
      let toolArgs: Record<string, unknown> = {};
      if (argsRaw) {
        try {
          const parsed = JSON.parse(argsRaw) as unknown;
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return { ok: false, error: "invalid-param:arguments" };
          }
          toolArgs = parsed as Record<string, unknown>;
        } catch {
          return { ok: false, error: "invalid-param:arguments" };
        }
      }
      return {
        ok: true,
        action,
        method: "POST",
        path: "",
        headers,
        body: {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: toolName, arguments: toolArgs },
        },
      };
    }

    default:
      return { ok: false, error: "app-action-not-found" };
  }
}
