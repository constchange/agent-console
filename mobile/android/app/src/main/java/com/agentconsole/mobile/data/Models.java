package com.agentconsole.mobile.data;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

public final class Models {
    private Models() {}

    public static final class ProjectGroup {
        public final String id;
        public final String name;
        public final int order;

        public ProjectGroup(String id, String name, int order) {
            this.id = id;
            this.name = name;
            this.order = order;
        }
    }

    public static final class Project {
        public final String id;
        public final String groupId;
        public final String name;
        public final String emoji;
        public final String color;
        public final int order;

        public Project(String id, String groupId, String name, String emoji, String color, int order) {
            this.id = id;
            this.groupId = groupId;
            this.name = name;
            this.emoji = emoji;
            this.color = color;
            this.order = order;
        }
    }

    public static final class Capabilities {
        public final boolean view;
        public final boolean viewEvents;
        public final boolean terminal;
        public final boolean recover;
        public final boolean message;
        public final boolean approve;
        public final boolean interrupt;

        public Capabilities(boolean view, boolean viewEvents, boolean terminal, boolean recover, boolean message, boolean approve, boolean interrupt) {
            this.view = view;
            this.viewEvents = viewEvents;
            this.terminal = terminal;
            this.recover = recover;
            this.message = message;
            this.approve = approve;
            this.interrupt = interrupt;
        }
    }

    public static final class Task {
        public final String id;
        public final String agentId;
        public final String adapter;
        public final String status;
        public final String summary;
        public final String createdAt;
        public final String updatedAt;
        public final int version;
        public final boolean active;

        public Task(
                String id,
                String agentId,
                String adapter,
                String status,
                String summary,
                String createdAt,
                String updatedAt,
                int version,
                boolean active
        ) {
            this.id = id;
            this.agentId = agentId;
            this.adapter = adapter;
            this.status = status;
            this.summary = summary;
            this.createdAt = createdAt;
            this.updatedAt = updatedAt;
            this.version = version;
            this.active = active;
        }
    }

    public static final class Agent {
        public final String id;
        public final String projectId;
        public final int order;
        public final String name;
        public final String kind;
        public final String emoji;
        public final String color;
        public final String status;
        public final Integer pid;
        public final String sessionId;
        public final String updatedAt;
        public final String createdAt;
        public final String workingDirectory;
        public final String goal;
        public final String note;
        public final String firstPrompt;
        public final String latestPrompt;
        public final String lastCompletedResponse;
        public final Task task;
        public final Capabilities capabilities;

        public Agent(
                String id,
                String projectId,
                int order,
                String name,
                String kind,
                String emoji,
                String color,
                String status,
                Integer pid,
                String sessionId,
                String updatedAt,
                String createdAt,
                String workingDirectory,
                String goal,
                String note,
                String firstPrompt,
                String latestPrompt,
                String lastCompletedResponse,
                Task task,
                Capabilities capabilities
        ) {
            this.id = id;
            this.projectId = projectId;
            this.order = order;
            this.name = name;
            this.kind = kind;
            this.emoji = emoji;
            this.color = color;
            this.status = status;
            this.pid = pid;
            this.sessionId = sessionId;
            this.updatedAt = updatedAt;
            this.createdAt = createdAt;
            this.workingDirectory = workingDirectory;
            this.goal = goal;
            this.note = note;
            this.firstPrompt = firstPrompt;
            this.latestPrompt = latestPrompt;
            this.lastCompletedResponse = lastCompletedResponse;
            this.task = task;
            this.capabilities = capabilities;
        }
    }

    public static final class Dashboard {
        public final String capturedAt;
        public final List<ProjectGroup> groups;
        public final List<Project> projects;
        public final List<Agent> agents;

        public Dashboard(String capturedAt, List<ProjectGroup> groups, List<Project> projects, List<Agent> agents) {
            this.capturedAt = capturedAt;
            this.groups = List.copyOf(groups);
            this.projects = List.copyOf(projects);
            this.agents = List.copyOf(agents);
        }

        public Project project(String id) {
            for (Project project : projects) if (project.id.equals(id)) return project;
            return null;
        }

        public ProjectGroup group(String id) {
            for (ProjectGroup group : groups) if (group.id.equals(id)) return group;
            return null;
        }

        public Agent agent(String id) {
            for (Agent agent : agents) if (agent.id.equals(id)) return agent;
            return null;
        }

        public List<Project> projectsIn(String groupId) {
            List<Project> result = new ArrayList<>();
            for (Project project : projects) if (project.groupId.equals(groupId)) result.add(project);
            result.sort(Comparator.comparingInt(project -> project.order));
            return result;
        }

        public List<Agent> agentsIn(String projectId) {
            List<Agent> result = new ArrayList<>();
            for (Agent agent : agents) if (agent.projectId.equals(projectId)) result.add(agent);
            result.sort(Comparator.comparingInt(agent -> agent.order));
            return result;
        }
    }

    public static final class TerminalFrame {
        public final String taskId;
        public final String content;
        public final String capturedAt;
        public final int sequence;
        public final int columns;
        public final int rows;

        public TerminalFrame(String taskId, String content, String capturedAt, int sequence, int columns, int rows) {
            this.taskId = taskId;
            this.content = content;
            this.capturedAt = capturedAt;
            this.sequence = sequence;
            this.columns = columns;
            this.rows = rows;
        }
    }

    public static final class HistoryEntry {
        public final String id;
        public final String role;
        public final String text;
        public final String timestamp;
        public final boolean truncated;

        public HistoryEntry(String id, String role, String text, String timestamp, boolean truncated) {
            this.id = id;
            this.role = role;
            this.text = text;
            this.timestamp = timestamp;
            this.truncated = truncated;
        }
    }

    public static final class HistoryPage {
        public final String agentId;
        public final String provider;
        public final String sessionId;
        public final String capturedAt;
        public final long sourceBytes;
        public final long scannedBytes;
        public final List<HistoryEntry> entries;
        public final Long nextBefore;
        public final boolean hasMore;

        public HistoryPage(
                String agentId,
                String provider,
                String sessionId,
                String capturedAt,
                long sourceBytes,
                long scannedBytes,
                List<HistoryEntry> entries,
                Long nextBefore,
                boolean hasMore
        ) {
            this.agentId = agentId;
            this.provider = provider;
            this.sessionId = sessionId;
            this.capturedAt = capturedAt;
            this.sourceBytes = sourceBytes;
            this.scannedBytes = scannedBytes;
            this.entries = List.copyOf(entries);
            this.nextBefore = nextBefore;
            this.hasMore = hasMore;
        }
    }

    public static Dashboard parseDashboard(JSONObject json) throws JSONException {
        List<ProjectGroup> groups = new ArrayList<>();
        JSONArray groupArray = json.getJSONArray("groups");
        for (int index = 0; index < groupArray.length(); index++) {
            JSONObject item = groupArray.getJSONObject(index);
            groups.add(new ProjectGroup(item.getString("id"), item.getString("name"), item.getInt("order")));
        }
        groups.sort(Comparator.comparingInt(group -> group.order));

        List<Project> projects = new ArrayList<>();
        JSONArray projectArray = json.getJSONArray("projects");
        for (int index = 0; index < projectArray.length(); index++) {
            JSONObject item = projectArray.getJSONObject(index);
            projects.add(new Project(
                    item.getString("id"),
                    item.getString("groupId"),
                    item.getString("name"),
                    clean(item, "emoji"),
                    clean(item, "color"),
                    item.getInt("order")
            ));
        }

        List<Agent> agents = new ArrayList<>();
        JSONArray agentArray = json.getJSONArray("agents");
        for (int index = 0; index < agentArray.length(); index++) agents.add(parseAgent(agentArray.getJSONObject(index)));
        return new Dashboard(json.getString("capturedAt"), groups, projects, agents);
    }

    public static Agent parseAgent(JSONObject item) throws JSONException {
        JSONObject capabilityJson = item.getJSONObject("capabilities");
        Capabilities capabilities = new Capabilities(
                capabilityJson.getBoolean("view"),
                capabilityJson.getBoolean("viewEvents"),
                capabilityJson.optBoolean("terminal", false),
                capabilityJson.optBoolean("recover", false),
                capabilityJson.getBoolean("message"),
                capabilityJson.getBoolean("approve"),
                capabilityJson.getBoolean("interrupt")
        );
        Task task = item.isNull("task") ? null : parseTask(item.getJSONObject("task"));
        return new Agent(
                item.getString("id"),
                item.getString("projectId"),
                item.getInt("order"),
                item.getString("name"),
                item.getString("kind"),
                clean(item, "emoji"),
                clean(item, "color"),
                item.getString("status"),
                nullableInteger(item, "pid"),
                clean(item, "sessionId"),
                item.getString("updatedAt"),
                nullable(item, "createdAt"),
                clean(item, "workingDirectory"),
                clean(item, "goal"),
                clean(item, "note"),
                clean(item, "firstPrompt"),
                clean(item, "latestPrompt"),
                clean(item, "lastCompletedResponse"),
                task,
                capabilities
        );
    }

    public static Task parseTask(JSONObject item) throws JSONException {
        return new Task(
                item.getString("id"),
                item.getString("agentId"),
                item.getString("adapter"),
                item.getString("status"),
                clean(item, "summary"),
                item.getString("createdAt"),
                item.getString("updatedAt"),
                item.getInt("version"),
                item.getBoolean("active")
        );
    }

    public static TerminalFrame parseTerminalFrame(JSONObject item) throws JSONException {
        return new TerminalFrame(
                item.getString("taskId"),
                clean(item, "content"),
                item.getString("capturedAt"),
                item.getInt("sequence"),
                item.getInt("columns"),
                item.getInt("rows")
        );
    }

    public static HistoryPage parseHistoryPage(JSONObject item) throws JSONException {
        List<HistoryEntry> entries = new ArrayList<>();
        JSONArray values = item.getJSONArray("entries");
        for (int index = 0; index < values.length(); index++) {
            JSONObject entry = values.getJSONObject(index);
            entries.add(new HistoryEntry(
                    entry.getString("id"),
                    entry.getString("role"),
                    clean(entry, "text"),
                    nullable(entry, "timestamp"),
                    entry.optBoolean("truncated", false)
            ));
        }
        Long nextBefore = item.isNull("nextBefore") ? null : item.getLong("nextBefore");
        return new HistoryPage(
                item.getString("agentId"),
                item.getString("provider"),
                item.getString("sessionId"),
                item.getString("capturedAt"),
                item.getLong("sourceBytes"),
                item.getLong("scannedBytes"),
                entries,
                nextBefore,
                item.getBoolean("hasMore")
        );
    }

    private static String clean(JSONObject item, String key) {
        return item.optString(key, "");
    }

    private static String nullable(JSONObject item, String key) {
        return item.isNull(key) ? null : item.optString(key, null);
    }

    private static Integer nullableInteger(JSONObject item, String key) {
        if (!item.has(key) || item.isNull(key)) return null;
        int value = item.optInt(key, 0);
        return value > 1 ? value : null;
    }
}
