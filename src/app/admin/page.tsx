"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
};

type AdminUser = {
  id: string;
  email: string;
  confirmed: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  conversationCount: number;
  promptCount: number;
  recentRequests: number;
  lastRequestAt: string | null;
  videoPro: boolean;
  videoProAdmin?: boolean;
  videoProExpiresAt: string | null;
};

type AdminConversation = {
  id: string;
  userId: string;
  userEmail: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  userPrompts: string[];
  messages: Message[];
};

type AdminStats = {
  totalUsers: number;
  confirmedUsers: number;
  totalConversations: number;
  totalUserPrompts: number;
  totalMessages: number;
  videoProUsers?: number;
};

function formatDate(value: string | null) {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

export default function AdminPage() {
  const supabase = useMemo(() => createClient(), []);
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [conversations, setConversations] = useState<AdminConversation[]>([]);

  const [tab, setTab] = useState<"chats" | "users">("chats");
  const [search, setSearch] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [expandedChatId, setExpandedChatId] = useState<string | null>(null);
  const [togglingUserId, setTogglingUserId] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getUser().then(({ data }) => {
      if (!mounted) return;
      setUser(data.user);
      setAuthChecked(true);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      setUser(session?.user ?? null);
      setAuthChecked(true);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [supabase]);

  const fetchAdminPayload = useCallback(async () => {
    const { data: sessionData, error: sessionError } =
      await supabase.auth.getSession();
    if (sessionError || !sessionData.session) {
      throw new Error("Please sign in first.");
    }

    const response = await fetch("/api/admin", {
      headers: {
        Authorization: `Bearer ${sessionData.session.access_token}`,
      },
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Could not load admin panel.");
    }

    return data as {
      stats: AdminStats;
      users: AdminUser[];
      conversations: AdminConversation[];
    };
  }, [supabase]);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchAdminPayload();
      setStats(data.stats);
      setUsers(data.users || []);
      setConversations(data.conversations || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load admin.");
    } finally {
      setLoading(false);
    }
  }, [fetchAdminPayload]);

  useEffect(() => {
    if (!user) return;
    let active = true;

    fetchAdminPayload()
      .then((data) => {
        if (!active) return;
        setError("");
        setStats(data.stats);
        setUsers(data.users || []);
        setConversations(data.conversations || []);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load admin.");
      });

    return () => {
      active = false;
    };
  }, [user, fetchAdminPayload]);

  const query = search.trim().toLowerCase();

  const filteredUsers = useMemo(() => {
    if (!query) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(query) ||
        u.id.toLowerCase().includes(query)
    );
  }, [users, query]);

  const filteredConversations = useMemo(() => {
    return conversations.filter((conv) => {
      if (selectedUserId && conv.userId !== selectedUserId) {
        return false;
      }
      if (!query) return true;
      if (conv.userEmail.toLowerCase().includes(query)) return true;
      if (conv.title.toLowerCase().includes(query)) return true;
      return conv.messages.some((m) =>
        m.content.toLowerCase().includes(query)
      );
    });
  }, [conversations, selectedUserId, query]);

  async function toggleVideoPro(target: AdminUser) {
    setTogglingUserId(target.id);
    setError("");
    try {
      const { data: sessionData, error: sessionError } =
        await supabase.auth.getSession();
      if (sessionError || !sessionData.session) {
        throw new Error("Please sign in first.");
      }

      const nextPro = !target.videoPro;
      const response = await fetch("/api/admin", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
        body: JSON.stringify({
          userId: target.id,
          enablePro: nextPro,
          days: 30,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Could not update user plan.");
      }
      setUsers((prev) =>
        prev.map((u) =>
          u.id === target.id
            ? {
                ...u,
                videoPro: nextPro,
                videoProExpiresAt: result.expiresAt || null,
              }
            : u
        )
      );
      setStats((prev) =>
        prev
          ? {
              ...prev,
              videoProUsers: Math.max(
                0,
                (prev.videoProUsers ?? 0) + (nextPro ? 1 : -1)
              ),
            }
          : prev
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not update plan.");
    } finally {
      setTogglingUserId(null);
    }
  }

  if (!authChecked) {
    return (
      <main className="admin-page">
        <div className="admin-card">Checking session...</div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="admin-page">
        <div className="admin-card">
          <div className="brand-logo">✦ ASTRION ADMIN</div>
          <p className="muted" style={{ margin: "16px 0 24px" }}>
            Please sign in with your admin account first.
          </p>
          <Link href="/" className="admin-primary-link">
            Go to Sign In
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="admin-shell">
      <header className="admin-header">
        <div>
          <div className="admin-title">
            <span>✦</span> ASTRION Admin Panel
          </div>
          <p className="admin-sub">Signed in as {user.email}</p>
        </div>

        <div className="admin-actions">
          <button
            type="button"
            className="admin-btn"
            onClick={loadAdminData}
            disabled={loading}
          >
            {loading ? "Refreshing..." : "↻ Refresh"}
          </button>
          <Link href="/" className="admin-btn">
            ← Back to Chat
          </Link>
        </div>
      </header>

      {error && (
        <div className="admin-error">
          <strong>Admin Access Error:</strong> {error}
        </div>
      )}

      {stats && (
        <section className="admin-stats">
          <div className="admin-stat-card">
            <span>TOTAL USERS</span>
            <strong>{stats.totalUsers}</strong>
          </div>
          <div className="admin-stat-card">
            <span>VIDEO PRO ($10/MO)</span>
            <strong>{stats.videoProUsers ?? 0}</strong>
          </div>
          <div className="admin-stat-card">
            <span>CONVERSATIONS</span>
            <strong>{stats.totalConversations}</strong>
          </div>
          <div className="admin-stat-card">
            <span>USER CHAT PROMPTS</span>
            <strong>{stats.totalUserPrompts}</strong>
          </div>
        </section>
      )}

      <section className="admin-toolbar">
        <div className="admin-tabs">
          <button
            type="button"
            className={`admin-tab ${tab === "chats" ? "active" : ""}`}
            onClick={() => setTab("chats")}
          >
            Chat Searches &amp; Data ({filteredConversations.length})
          </button>
          <button
            type="button"
            className={`admin-tab ${tab === "users" ? "active" : ""}`}
            onClick={() => setTab("users")}
          >
            Users ({filteredUsers.length})
          </button>
        </div>

        <input
          type="search"
          className="admin-search"
          placeholder="Search by user email, prompt, or reply..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </section>

      {selectedUserId && (
        <div className="admin-filter-pill">
          <span>
            Filtering chats for:{" "}
            <strong>
              {users.find((u) => u.id === selectedUserId)?.email ||
                selectedUserId}
            </strong>
          </span>
          <button type="button" onClick={() => setSelectedUserId(null)}>
            Clear filter ×
          </button>
        </div>
      )}

      {tab === "users" ? (
        <section className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Email</th>
                <th>Status</th>
                <th>Video Plan ($10/mo)</th>
                <th>Conversations</th>
                <th>Prompts</th>
                <th>Joined</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.map((u) => (
                <tr key={u.id}>
                  <td>{u.email}</td>
                  <td>
                    <span
                      className={`admin-badge ${
                        u.confirmed ? "ok" : "pending"
                      }`}
                    >
                      {u.confirmed ? "Confirmed" : "Pending"}
                    </span>
                  </td>
                  <td>
                    <span className={`admin-badge ${u.videoPro ? "ok" : "pending"}`}>
                      {u.videoProAdmin
                        ? "Admin (Free Pro)"
                        : u.videoPro
                          ? "Video Pro ($10/mo)"
                          : "Free"}
                    </span>
                  </td>
                  <td>{u.conversationCount}</td>
                  <td>{u.promptCount}</td>
                  <td>{formatDate(u.createdAt)}</td>
                  <td style={{ display: "flex", gap: 6 }}>
                    {!u.videoProAdmin && (
                      <button
                        type="button"
                        className={`admin-mini-btn ${u.videoPro ? "active" : ""}`}
                        disabled={togglingUserId === u.id}
                        onClick={() => void toggleVideoPro(u)}
                      >
                        {togglingUserId === u.id
                          ? "Updating..."
                          : u.videoPro
                            ? "Revoke Pro"
                            : "Activate $10/mo"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="admin-mini-btn"
                      onClick={() => {
                        setSelectedUserId(u.id);
                        setTab("chats");
                      }}
                    >
                      View Chats
                    </button>
                  </td>
                </tr>
              ))}
              {filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={7} className="admin-empty">
                    No matching users found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      ) : (
        <section className="admin-chats">
          {filteredConversations.map((conv) => {
            const isExpanded = expandedChatId === conv.id;
            return (
              <article className="admin-chat-card" key={conv.id}>
                <div className="admin-chat-top">
                  <div>
                    <div className="admin-chat-user">{conv.userEmail}</div>
                    <h2 className="admin-chat-title">{conv.title}</h2>
                    <div className="admin-chat-meta">
                      {conv.userPrompts.length} user prompts ·{" "}
                      {conv.messageCount} total messages · Updated{" "}
                      {formatDate(conv.updatedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="admin-mini-btn"
                    onClick={() =>
                      setExpandedChatId(isExpanded ? null : conv.id)
                    }
                  >
                    {isExpanded ? "Hide Full Chat" : "View Full Chat"}
                  </button>
                </div>

                {!isExpanded && conv.userPrompts.length > 0 && (
                  <div className="admin-prompts-preview">
                    {conv.userPrompts.map((p, idx) => (
                      <div className="admin-prompt-chip" key={idx}>
                        <span>User asked:</span> {p}
                      </div>
                    ))}
                  </div>
                )}

                {isExpanded && (
                  <div className="admin-thread">
                    {conv.messages.map((m, idx) => (
                      <div
                        key={idx}
                        className={`admin-thread-msg ${
                          m.role === "user" ? "user" : "assistant"
                        }`}
                      >
                        <strong>
                          {m.role === "user" ? conv.userEmail : "ASTRION AI"}
                        </strong>
                        <div className="admin-thread-text">{m.content}</div>
                        {m.image && (
                          <img
                            src={m.image}
                            alt={m.content || "Shared image"}
                            className="generated-image"
                            style={{ marginTop: 10, maxWidth: 300 }}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </article>
            );
          })}

          {filteredConversations.length === 0 && !loading && (
            <div className="admin-empty-box">
              No chat records match your current filter.
            </div>
          )}
        </section>
      )}
    </main>
  );
}
