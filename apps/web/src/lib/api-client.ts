/**
 * API Client for backend communication
 * Handles authentication, token refresh, and typed API calls
 */

import type { SavePayload } from './annotation-payload';
import type { ImageFilterContract } from './explore-filter-contract';
import type { ClassificationOutcome, ClassQuestion } from './image-classes';
import type { MyWork } from './my-work';
import type { PredictionItem, PredictionRow } from './suggestions';
import type { ModelSettings, ProjectModelSettings } from './model-settings';
import type { SimplifyCounts } from './simplify';
import type { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import axios from 'axios';

// Types
export interface User {
  id: string;
  email: string;
  username: string;
  full_name: string | null;
  role: 'admin' | 'member' | 'annotator';
  is_active: boolean;
  created_at: string;
}

// User Activity types (for admin panel)
export interface RecentActivityItem {
  id: number;
  type: 'task' | 'job';
  name: string;
  status: string;
  updatedAt: string;
}

export interface UserActivity {
  assignedTasks: number;
  assignedJobs: number;
  completedJobs: number;
  completionRate: number;
  recentItems: RecentActivityItem[];
}

// Backend response format (snake_case)
interface UserActivityResponse {
  assigned_tasks: number;
  assigned_jobs: number;
  completed_jobs: number;
  completion_rate: number;
  recent_items: {
    id: number;
    type: string;
    name: string;
    status: string;
    updated_at: string;
  }[];
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: User;
}

export interface TokenOnlyResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export interface ApiResponse<T> {
  data: T;
  message: string;
  status_code: number;
  meta: unknown | null;
}

export interface Project {
  id: number;
  name: string;
  description: string | null;
  readme: string | null;
  owner_id: string;
  is_archived: boolean;
  /** Words to find it by, the same for everybody. Missing while the server is older than this page. */
  tags?: string[];
  created_at: string;
  updated_at: string;
}

export interface ProjectDetail extends Project {
  labels: Label[];
  task_count: number;
  member_count: number;
  annotation_types: string[];
  allowed_model_ids: string[] | null;
  model_settings: ProjectModelSettings;
  user_role: 'owner' | 'maintainer' | 'annotator' | 'viewer';
}

// Label attribute definition (schema for annotation attributes)
export type AttributeType = 'text' | 'number' | 'boolean' | 'select';

export interface LabelAttributeDefinition {
  id: string;
  name: string;
  type: AttributeType;
  required?: boolean;
  default_value?: string | number | boolean;
  options?: string[]; // For 'select' type
  description?: string;
  min?: number; // For 'number' type
  max?: number; // For 'number' type
}

export interface Label {
  id: string;
  name: string;
  color: string;
  project_id: number;
  created_at?: string;
  // Backend field name is attributes_schema
  attributes_schema?: LabelAttributeDefinition[];
}

export interface Task {
  id: number;
  name: string;
  description: string | null;
  status: string;
  is_archived: boolean;
  assignee_id: string | null;
  assignee?: MemberUserInfo | null;
  /** Everyone the task's jobs are assigned to. In lists only. */
  job_assignees?: MemberUserInfo[];
  project_id: number;
  split: 'train' | 'val' | 'test' | null;
  total_images: number;
  annotated_images: number;
  created_at: string;
  updated_at: string;
}

export interface TaskDetail extends Task {
  job_count: number;
}

export interface Job {
  id: string;
  name: string | null;
  status: string;
  is_archived: boolean;
  assignee_id: string | null;
  assignee?: MemberUserInfo | null;
  task_id: string;
  total_images: number;
  annotated_images: number;
  /** Set when a reviewer returned the job; stays until the job is accepted. */
  rejection_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface JobDetail extends Job {
  image_count: number;
  project_id: number | null;
  labels: Label[];
  allowed_model_ids: string[] | null;
  model_settings: ProjectModelSettings;
}

// Types for Task Creation Flow
export interface MockImage {
  filename: string;
  width?: number;
  height?: number;
  file_size_bytes?: number;
  checksum_sha256?: string;
}

export interface TaskCreateWithImages {
  name: string;
  description?: string;
  assignee_id?: string;
  split?: 'train' | 'val' | 'test' | null;
  chunk_size: number;
  distribution_order: 'sequential' | 'random';
  images: MockImage[];
}

export interface JobPreview {
  sequence_number: number;
  image_count: number;
}

export interface TaskCreationPreview {
  task_name: string;
  total_images: number;
  chunk_size: number;
  distribution_order: string;
  jobs: JobPreview[];
}

export interface TaskWithJobsResponse {
  task: Task;
  jobs: Job[];
  total_images: number;
  duplicate_count: number;
  duplicate_filenames: string[];
}

export interface ProjectMember {
  id: string;
  user_id: string;
  project_id: number;
  role: string;
  allowed_task_ids: number[] | null;
  allowed_job_ids: number[] | null;
  created_at: string;
  updated_at: string;
  user?: User;
}

export interface MemberUserInfo {
  id: string;
  username: string;
  full_name: string | null;
}

export interface ProjectActivity {
  id: string;
  project_id: number;
  entity_type: 'task' | 'job' | 'label' | 'member' | 'project';
  entity_id: string | null;
  assignee_id: string | null;
  status: 'pending' | 'assigned' | 'in_progress' | 'completed' | 'review' | 'approved' | 'rejected';
  action: 'created' | 'updated' | 'deleted' | 'status_changed' | 'assigned';
  actor_id: string | null;
  actor_name: string | null;
  previous_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  created_at: string;
}

// Storage keys
const ACCESS_TOKEN_KEY = 'access_token';
const REFRESH_TOKEN_KEY = 'refresh_token';
const USER_KEY = 'user';
const TOKEN_EXPIRY_KEY = 'token_expiry';

// Token management
export const getAccessToken = (): string | null => localStorage.getItem(ACCESS_TOKEN_KEY);
export const getRefreshToken = (): string | null => localStorage.getItem(REFRESH_TOKEN_KEY);
export const getStoredUser = (): User | null => {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null');
  } catch {
    return null;
  }
};

export const getTokenExpiry = (): number | null => {
  const expiry = localStorage.getItem(TOKEN_EXPIRY_KEY);
  return expiry ? parseInt(expiry, 10) : null;
};

export const isTokenExpired = (): boolean => {
  const expiry = getTokenExpiry();
  if (!expiry) return true;
  // Add 30 second buffer to refresh before actual expiration
  return Date.now() >= expiry - 30000;
};

export const setTokens = (accessToken: string, refreshToken: string, user: User, expiresIn?: number): void => {
  localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  localStorage.setItem(USER_KEY, JSON.stringify(user));

  if (expiresIn) {
    const expiryTime = Date.now() + expiresIn * 1000;
    localStorage.setItem(TOKEN_EXPIRY_KEY, expiryTime.toString());
  }
  window.dispatchEvent(new Event('auth-token-changed'));
};

export const updateStoredUser = (user: User): void => {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
};

export const clearTokens = (): void => {
  localStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(TOKEN_EXPIRY_KEY);
  window.dispatchEvent(new Event('auth-token-changed'));
};

// API Base URL - Uses VITE_CORE_API_URL for management APIs (auth, projects, admin, etc.)
// In production, this should be empty string since nginx proxies /api/v1/* to the backend
// In development, this should be http://localhost:18711
export const API_BASE_URL = import.meta.env.VITE_CORE_API_URL !== undefined
  ? import.meta.env.VITE_CORE_API_URL
  : 'http://localhost:18711';

let pendingRefresh: Promise<string> | null = null;

/**
 * Get a new access token. Callers share one request. The session is dropped only when the server
 * refuses the refresh token: an unreachable or failing API says nothing about it.
 */
const refreshAccessToken = (): Promise<string> => {
  pendingRefresh ??= (async () => {
    const refreshToken = getRefreshToken();
    if (!refreshToken) {
      clearTokens();
      throw new Error('Your session has ended. Sign in again.');
    }
    try {
      const formData = new FormData();
      formData.append('refresh_token', refreshToken);
      const response = await axios.post<ApiResponse<TokenOnlyResponse>>(
        `${API_BASE_URL}/api/v1/auth/refresh`,
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );
      const { access_token, expires_in } = response.data.data;
      const user = getStoredUser();
      if (user) setTokens(access_token, refreshToken, user, expires_in);
      return access_token;
    } catch (error) {
      if (isSessionRejected(error)) clearTokens();
      throw error;
    }
  })().finally(() => {
    pendingRefresh = null;
  });
  return pendingRefresh;
};

/** True when the server itself said that this session is not valid (any more). */
export const isSessionRejected = (error: unknown): boolean => {
  const status = axios.isAxiosError(error) ? error.response?.status : undefined;
  return status === 401 || status === 403;
};

// Create axios instance
export const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

type OwnedRequest = InternalAxiosRequestConfig & { _retry?: boolean; _userId?: string };

/** What one user asked for is not sent as another, who may have signed in while the request waited for a new token. */
const assertSameUser = ({ _userId }: OwnedRequest): void => {
  const current = getStoredUser()?.id;
  if (_userId && current && current !== _userId) throw new Error('Somebody else is signed in now.');
};

/** The access token for a request. An expired one is renewed first, so that a page opened later does not start with a row of 401s. */
export const freshAccessToken = async (): Promise<string | null> => {
  if (getAccessToken() && getTokenExpiry() && isTokenExpired()) await refreshAccessToken().catch(() => undefined);
  return getAccessToken();
};

/** Calls that carry their own credentials: a 401 from them is an answer, not an expired session. */
const isPublicAuthCall = (url = '') => /\/auth\/(login|register|refresh|logout|first-user-check)$/.test(url);

// Request interceptor - add auth header
apiClient.interceptors.request.use(
  async (config: OwnedRequest) => {
    if (!isPublicAuthCall(config.url)) {
      config._userId ??= getStoredUser()?.id;
      await freshAccessToken();
      assertSameUser(config);
    }
    const token = getAccessToken();
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor - on a 401, renew the token once and repeat the request
apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as OwnedRequest | undefined;
    if (
      error.response?.status !== 401 ||
      !originalRequest ||
      originalRequest._retry ||
      isPublicAuthCall(originalRequest.url)
    ) {
      return Promise.reject(error);
    }
    originalRequest._retry = true;
    let token: string;
    try {
      token = await refreshAccessToken();
    } catch (refreshError) {
      return Promise.reject(isSessionRejected(refreshError) ? error : refreshError);
    }
    if (originalRequest.headers) originalRequest.headers.Authorization = `Bearer ${token}`;
    return apiClient(originalRequest);
  }
);

// ============================================================================
// Auth API
// ============================================================================

export const authApi = {
  async login(email: string, password: string): Promise<TokenResponse> {
    const formData = new URLSearchParams();
    formData.append('username', email); // OAuth2 uses 'username' field
    formData.append('password', password);

    const response = await apiClient.post<ApiResponse<TokenResponse>>(
      '/api/v1/auth/login',
      formData,
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );
    return response.data.data;
  },

  async register(data: {
    email: string;
    username: string;
    password: string;
    confirm_password: string;
    full_name: string;
    role?: string;
  }): Promise<TokenResponse> {
    const response = await apiClient.post<ApiResponse<TokenResponse>>(
      '/api/v1/auth/register',
      data
    );
    return response.data.data;
  },

  async checkFirstUser(): Promise<{ is_first_user: boolean }> {
    const response = await apiClient.get<ApiResponse<{ is_first_user: boolean }>>(
      '/api/v1/auth/first-user-check'
    );
    return response.data.data;
  },

  async logout(refreshToken: string): Promise<void> {
    const formData = new FormData();
    formData.append('refresh_token', refreshToken);
    await apiClient.post('/api/v1/auth/logout', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },

  async getMe(): Promise<User> {
    const response = await apiClient.get<ApiResponse<User>>('/api/v1/auth/me');
    return response.data.data;
  },

  async updateProfile(data: {
    full_name?: string;
    current_password?: string;
    new_password?: string;
    confirm_new_password?: string;
  }): Promise<User> {
    const formData = new FormData();
    if (data.full_name) formData.append('full_name', data.full_name);
    if (data.current_password) formData.append('current_password', data.current_password);
    if (data.new_password) {
      formData.append('new_password', data.new_password);
      // A new password signs out every device but the one that is named here
      const refreshToken = getRefreshToken();
      if (refreshToken) formData.append('refresh_token', refreshToken);
    }
    if (data.confirm_new_password) formData.append('confirm_new_password', data.confirm_new_password);

    const response = await apiClient.patch<ApiResponse<User>>('/api/v1/auth/me', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    // The server refuses every access token from before a new password, the one of this device too. Images are loaded without a second try, so it is renewed now. If that fails, the next request tries again.
    if (data.new_password) await refreshAccessToken().catch(() => undefined);
    return response.data.data;
  },
};

/** A personal access token as the server lists it, without the token itself. */
export interface AccessToken {
  id: string;
  name: string;
  is_read_only: boolean;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export const accessTokensApi = {
  async list(): Promise<AccessToken[]> {
    const response = await apiClient.get<ApiResponse<AccessToken[]>>('/api/v1/auth/tokens');
    return response.data.data;
  },

  /** The only answer that holds the token. */
  async create(data: { name: string; expires_in_days: number; is_read_only: boolean }): Promise<AccessToken & { token: string }> {
    const response = await apiClient.post<ApiResponse<AccessToken & { token: string }>>('/api/v1/auth/tokens', data);
    return response.data.data;
  },

  async withdraw(id: string): Promise<void> {
    await apiClient.delete(`/api/v1/auth/tokens/${id}`);
  },
};

// ============================================================================
// Admin API
// ============================================================================

export const adminApi = {
  async listUsers(): Promise<User[]> {
    const response = await apiClient.get<ApiResponse<User[]>>('/api/v1/admin/users');
    return response.data.data;
  },

  async updateUserRole(userId: string, role: string): Promise<User> {
    const response = await apiClient.patch<ApiResponse<User>>(`/api/v1/admin/users/${userId}/role`, { role });
    return response.data.data;
  },

  async toggleUserActive(userId: string, isActive: boolean): Promise<User> {
    const response = await apiClient.patch<ApiResponse<User>>(`/api/v1/admin/users/${userId}/active`, { is_active: isActive });
    return response.data.data;
  },

  /** Refused with 409 when the user owns projects, unless those may be deleted too. */
  async deleteUser(userId: string, deleteProjects = false): Promise<void> {
    await apiClient.delete(`/api/v1/admin/users/${userId}`, { params: deleteProjects ? { delete_projects: true } : undefined });
  },

  async getUserActivity(userId: string): Promise<UserActivity> {
    const response = await apiClient.get<ApiResponse<UserActivityResponse>>(
      `/api/v1/admin/users/${userId}/activity`
    );
    const data = response.data.data;
    return {
      assignedTasks: data.assigned_tasks,
      assignedJobs: data.assigned_jobs,
      completedJobs: data.completed_jobs,
      completionRate: data.completion_rate,
      recentItems: data.recent_items.map((item) => ({
        id: item.id,
        type: item.type as 'task' | 'job',
        name: item.name,
        status: item.status,
        updatedAt: item.updated_at,
      })),
    };
  },
};

// ============================================================================
// Projects API
// ============================================================================

export const projectsApi = {
  async list(includeArchived = false): Promise<Project[]> {
    const response = await apiClient.get<ApiResponse<Project[]>>('/api/v1/projects', {
      params: { include_archived: includeArchived },
    });
    return response.data.data;
  },

  async get(projectId: number): Promise<ProjectDetail> {
    const response = await apiClient.get<ApiResponse<ProjectDetail>>(`/api/v1/projects/${projectId}`);
    return response.data.data;
  },

  async create(data: { name: string; description?: string }): Promise<Project> {
    // Auto-generate slug from name: lowercase, replace spaces/special chars with hyphens
    const slug =
      data.name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || `project-${Date.now().toString(36)}`;

    const response = await apiClient.post<ApiResponse<Project>>('/api/v1/projects', {
      ...data,
      slug,
    });
    return response.data.data;
  },

  async update(projectId: number | string, data: {
    name?: string;
    description?: string;
    readme?: string;
    annotation_types?: string[];
    allowed_model_ids?: string[] | null;
    /** Only what is given changes: null clears one setting, or everything about a model. */
    model_settings?: Record<string, ModelSettings | null>;
    tags?: string[];
  }): Promise<Project> {
    const response = await apiClient.patch<ApiResponse<Project>>(`/api/v1/projects/${projectId}`, data);
    return response.data.data;
  },

  async archive(projectId: number): Promise<Project> {
    const response = await apiClient.post<ApiResponse<Project>>(`/api/v1/projects/${projectId}/archive`);
    return response.data.data;
  },

  async unarchive(projectId: number): Promise<Project> {
    const response = await apiClient.post<ApiResponse<Project>>(`/api/v1/projects/${projectId}/unarchive`);
    return response.data.data;
  },

  async delete(projectId: number): Promise<void> {
    await apiClient.delete(`/api/v1/projects/${projectId}`);
  },

  async getActivity(projectId: number, limit = 100, offset = 0): Promise<{
    data: ProjectActivity[];
    total: number;
  }> {
    const response = await apiClient.get<ApiResponse<ProjectActivity[]>>(
      `/api/v1/projects/${projectId}/activity`,
      { params: { limit, offset } }
    );
    return {
      data: response.data.data,
      total: (response.data.meta as { total: number })?.total || 0,
    };
  },
};

// ============================================================================
// Labels API (Project Labels)
// ============================================================================

export const labelsApi = {
  async create(projectId: number, data: {
    name: string;
    color: string;
    attributes_schema?: LabelAttributeDefinition[];
  }): Promise<Label> {
    const response = await apiClient.post<ApiResponse<Label>>(
      `/api/v1/projects/${projectId}/labels`,
      data
    );
    return response.data.data;
  },

  async update(projectId: number, labelId: string, data: {
    name?: string;
    color?: string;
    attributes_schema?: LabelAttributeDefinition[];
  }): Promise<Label> {
    const response = await apiClient.patch<ApiResponse<Label>>(
      `/api/v1/projects/${projectId}/labels/${labelId}`,
      data
    );
    return response.data.data;
  },

  async delete(projectId: number, labelId: string): Promise<void> {
    await apiClient.delete(`/api/v1/projects/${projectId}/labels/${labelId}`);
  },
};

// ============================================================================
// Tasks API
// ============================================================================

export const tasksApi = {
  async list(projectId: number, status?: string, includeArchived = false): Promise<Task[]> {
    const response = await apiClient.get<ApiResponse<Task[]>>(`/api/v1/projects/${projectId}/tasks`, {
      params: {
        task_status: status || undefined,
        include_archived: includeArchived
      },
    });
    return response.data.data;
  },

  async get(taskId: string): Promise<TaskDetail> {
    const response = await apiClient.get<ApiResponse<TaskDetail>>(`/api/v1/tasks/${taskId}`);
    return response.data.data;
  },

  async create(projectId: number, data: { name: string; description?: string }): Promise<Task> {
    const response = await apiClient.post<ApiResponse<Task>>(`/api/v1/projects/${projectId}/tasks`, data);
    return response.data.data;
  },

  async assign(taskId: number, assigneeId: string | null): Promise<Task> {
    const response = await apiClient.post<ApiResponse<Task>>(`/api/v1/tasks/${taskId}/assign`, { assignee_id: assigneeId });
    return response.data.data;
  },

  async archive(taskId: number): Promise<Task> {
    const response = await apiClient.post<ApiResponse<Task>>(`/api/v1/tasks/${taskId}/archive`);
    return response.data.data;
  },

  async unarchive(taskId: number): Promise<Task> {
    const response = await apiClient.post<ApiResponse<Task>>(`/api/v1/tasks/${taskId}/unarchive`);
    return response.data.data;
  },

  async delete(taskId: number): Promise<void> {
    await apiClient.delete(`/api/v1/tasks/${taskId}`);
  },

  async update(taskId: number, data: Partial<{ name: string; description: string; split: 'train' | 'val' | 'test' | null }>): Promise<Task> {
    const response = await apiClient.patch<ApiResponse<Task>>(`/api/v1/tasks/${taskId}`, data);
    return response.data.data;
  },

  async preview(projectId: number, data: TaskCreateWithImages): Promise<TaskCreationPreview> {
    const response = await apiClient.post<ApiResponse<TaskCreationPreview>>(
      `/api/v1/projects/${projectId}/tasks/preview`,
      data
    );
    return response.data.data;
  },

  async createWithImages(projectId: number, data: TaskCreateWithImages): Promise<TaskWithJobsResponse> {
    const response = await apiClient.post<ApiResponse<TaskWithJobsResponse>>(
      `/api/v1/projects/${projectId}/tasks/create-with-images`,
      data
    );
    return response.data.data;
  },
};

// ============================================================================
// Jobs API
// ============================================================================

export const jobsApi = {
  /** What waits for the signed-in user in all of their projects. */
  async mine(): Promise<MyWork> {
    const response = await apiClient.get<ApiResponse<MyWork>>('/api/v1/jobs/mine');
    return response.data.data;
  },

  async list(taskId: string, status?: string, includeArchived = false): Promise<Job[]> {
    const response = await apiClient.get<ApiResponse<Job[]>>(`/api/v1/tasks/${taskId}/jobs`, {
      params: { 
        job_status: status || undefined,
        include_archived: includeArchived 
      },
    });
    return response.data.data;
  },

  async get(jobId: string): Promise<JobDetail> {
    const response = await apiClient.get<ApiResponse<JobDetail>>(`/api/v1/jobs/${jobId}`);
    return response.data.data;
  },

  async assign(jobId: string, assigneeId: string): Promise<Job> {
    const response = await apiClient.post<ApiResponse<Job>>(`/api/v1/jobs/${jobId}/assign`, {
      assignee_id: assigneeId,
    });
    return response.data.data;
  },

  async unassign(jobId: string): Promise<Job> {
    const response = await apiClient.post<ApiResponse<Job>>(`/api/v1/jobs/${jobId}/unassign`);
    return response.data.data;
  },

  /**
   * Sync annotations for a job
   */
  async syncAnnotations(jobId: string, payload: { images: SavePayload }, signal?: AbortSignal): Promise<{ synced_images: string[], total_operations: number, created_ids: Record<string, string> }> {
    const response = await apiClient.post<ApiResponse<{ synced_images: string[], total_operations: number, created_ids: Record<string, string> }>>(
      `/api/v1/jobs/${jobId}/annotations/sync`,
      payload,
      { signal }
    );
    return response.data.data;
  },

  async start(jobId: string): Promise<Job> {
    const response = await apiClient.post<ApiResponse<Job>>(`/api/v1/jobs/${jobId}/start`);
    return response.data.data;
  },

  async complete(jobId: string): Promise<Job> {
    const response = await apiClient.post<ApiResponse<Job>>(`/api/v1/jobs/${jobId}/complete`);
    return response.data.data;
  },

  /** Accept a completed job, or return it to the annotator with a reason. Owners and maintainers only. */
  async approve(jobId: string, isApproved: boolean, rejectionReason?: string): Promise<Job> {
    const response = await apiClient.post<ApiResponse<Job>>(`/api/v1/jobs/${jobId}/approve`, {
      is_approved: isApproved,
      rejection_reason: rejectionReason || undefined,
    });
    return response.data.data;
  },

  /** Send a returned job back into work. `start` accepts only pending and assigned jobs. */
  async reopen(jobId: string): Promise<Job> {
    const response = await apiClient.patch<ApiResponse<Job>>(`/api/v1/jobs/${jobId}`, { status: 'in_progress' });
    return response.data.data;
  },

  async archive(jobId: string): Promise<Job> {
    const response = await apiClient.post<ApiResponse<Job>>(`/api/v1/jobs/${jobId}/archive`);
    return response.data.data;
  },

  async unarchive(jobId: string): Promise<Job> {
    const response = await apiClient.post<ApiResponse<Job>>(`/api/v1/jobs/${jobId}/unarchive`);
    return response.data.data;
  },

  async delete(jobId: string): Promise<void> {
    await apiClient.delete(`/api/v1/jobs/${jobId}`);
  },
};

// ============================================================================
// Project Members API
// ============================================================================

export interface AvailableUser {
  id: string;
  email: string;
  username: string;
  full_name: string | null;
}

export const membersApi = {
  async list(projectId: number): Promise<ProjectMember[]> {
    const response = await apiClient.get<ApiResponse<ProjectMember[]>>(`/api/v1/projects/${projectId}/members`);
    return response.data.data;
  },

  async listAvailable(projectId: number): Promise<AvailableUser[]> {
    const response = await apiClient.get<ApiResponse<AvailableUser[]>>(`/api/v1/projects/${projectId}/available-users`);
    return response.data.data;
  },

  async add(projectId: number, data: { user_id: string; role: string }): Promise<ProjectMember> {
    const response = await apiClient.post<ApiResponse<ProjectMember>>(`/api/v1/projects/${projectId}/members`, data);
    return response.data.data;
  },

  async remove(projectId: number, memberId: string): Promise<void> {
    await apiClient.delete(`/api/v1/projects/${projectId}/members/${memberId}`);
  },
};

// ============================================================================
// Images API (Job Images)
// ============================================================================

export interface ImageResponse {
  id: string;
  job_id: number;
  filename: string;
  s3_key: string;
  s3_bucket: string;
  width: number;
  height: number;
  thumbnail_s3_key: string | null;
  file_size_bytes: number | null;
  mime_type: string | null;
  checksum_sha256: string | null;
  metadata: Record<string, unknown> | null;
  sequence_number: number;
  is_annotated: boolean;
  shared_image_id: string | null;
  /** Boxes and polygons on it. Only in the list of a job's images. */
  annotation_count?: number | null;
  created_at: string;
  updated_at: string;
}

export interface ImageListResponse {
  images: ImageResponse[];
  total: number;
  page: number;
  page_size: number;
}

export const imagesApi = {
  /**
   * List images for a job with pagination
   */
  async listForJob(jobId: string, page = 1, pageSize = 50): Promise<ImageListResponse> {
    const response = await apiClient.get<ApiResponse<ImageListResponse>>(
      `/api/v1/jobs/${jobId}/images`,
      { params: { page, page_size: pageSize } }
    );
    return response.data.data;
  },

  /** Pages through every image for a job; the server caps page_size at 200. */
  async listAllForJob(jobId: string): Promise<ImageListResponse> {
    const pageSize = 200;
    const first = await imagesApi.listForJob(jobId, 1, pageSize);
    // The first page tells how many there are, and the others do not wait for each other
    const others = Array.from({ length: Math.max(0, Math.ceil(first.total / pageSize) - 1) }, (_, index) => index + 2);
    const next = await Promise.all(others.map((page) => imagesApi.listForJob(jobId, page, pageSize)));
    const images = [first, ...next].flatMap((page) => page.images);

    return { ...first, images, page: 1, page_size: images.length };
  },

  /**
   * Get a single image by ID
   */
  async get(imageId: string): Promise<ImageResponse> {
    const response = await apiClient.get<ApiResponse<ImageResponse>>(`/api/v1/images/${imageId}`);
    return response.data.data;
  },

  /**
   * Construct the full image URL for display
   * For job images, uses the public job image endpoint (no auth required)
   * For other images, uses the share thumbnail endpoint (requires auth)
   */
  getImageUrl(s3Key: string, jobId?: string, imageId?: string): string {
    // If we have jobId and imageId, use the public job image endpoint
    if (jobId && imageId) {
      return `${API_BASE_URL}/api/v1/jobs/${jobId}/images/${imageId}/thumbnail`;
    }
    // Fallback to share endpoint (requires auth)
    return `${API_BASE_URL}/api/v1/share/thumbnail/${encodeURIComponent(s3Key)}`;
  },

  /**
   * Construct the full-size image URL for canvas rendering
   * Uses the /file endpoint which returns the original image
   */
  getFullImageUrl(s3Key: string, jobId?: string, imageId?: string): string {
    // If we have jobId and imageId, use the public job image file endpoint
    if (jobId && imageId) {
      return `${API_BASE_URL}/api/v1/jobs/${jobId}/images/${imageId}/file`;
    }
    // Fallback to share endpoint (requires auth)
    return `${API_BASE_URL}/api/v1/share/thumbnail/${encodeURIComponent(s3Key)}`;
  },
};

// ============================================================================
// Annotations API (Detections, Segmentations)
// ============================================================================

// Detection (Bounding Box) types
export interface DetectionCreate {
  label_id: string;
  x_min: number;  // Normalized 0-1
  y_min: number;
  x_max: number;
  y_max: number;
  rotation?: number;
  confidence?: number;
  source?: string;  // 'manual' | 'model:{model_id}' | 'import'
  attributes?: Record<string, unknown>;
  prediction_id?: string;  // The suggestion accepted with this label
}

export interface DetectionUpdate {
  label_id?: string;
  x_min?: number;
  y_min?: number;
  x_max?: number;
  y_max?: number;
  rotation?: number;
  confidence?: number;
  attributes?: Record<string, unknown>;
}

export interface DetectionResponse {
  id: string;
  image_id: string;
  label_id: string;
  x_min: number;
  y_min: number;
  x_max: number;
  y_max: number;
  rotation: number | null;
  confidence: number | null;
  source: string;
  attributes: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  prediction_id?: string | null;
}

// Segmentation (Polygon) types
export interface SegmentationCreate {
  label_id: string;
  format?: string;  // 'polygon' | 'rle' | 'bitmap'
  polygon?: number[][];  // [[x1,y1], [x2,y2], ...] normalized 0-1
  rle?: Record<string, unknown>;
  area?: number;
  confidence?: number;
  source?: string;  // 'manual' | 'model:{model_id}' | 'import'
  attributes?: Record<string, unknown>;
  prediction_id?: string;  // The suggestion accepted with this label
}

export interface SegmentationUpdate {
  label_id?: string;
  polygon?: number[][];
  rle?: Record<string, unknown>;
  area?: number;
  confidence?: number;
  attributes?: Record<string, unknown>;
}

export interface SegmentationResponse {
  id: string;
  image_id: string;
  label_id: string;
  format: string;
  polygon: number[][] | null;
  rle: Record<string, unknown> | null;
  area: number | null;
  confidence: number | null;
  source: string;
  attributes: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  prediction_id?: string | null;
}

// Combined annotations response
export interface ImageAnnotationsResponse {
  image_id: string;
  tags: unknown[];
  detections: DetectionResponse[];
  segmentations: SegmentationResponse[];
  keypoints: unknown[];
  /** What models suggested and nobody decided on yet. */
  predictions: PredictionRow[];
}

/** What a model found on an image, to be stored as suggestions. `run.id` is the same for every image that the model was asked about in one go. */
export interface PredictionsCreate {
  run: { id: string; model_id: string; model_name: string; settings?: Record<string, unknown> };
  items: PredictionItem[];
}

export interface PredictionsAnswer {
  /** Those that are new. */
  predictions: PredictionRow[];
  /** How many are on the image already, as a label or as a suggestion. */
  known: number;
  rejected_before: number;
}

/** The open suggestions of a job. `by_percent` counts them for every whole percent of confidence, from 0 to 100. */
export interface SuggestionSummary {
  open: number;
  /** By the ID of the image in the job. */
  images: Record<string, number>;
  by_percent: number[];
  without_confidence: number;
  labels: Array<{ label_id: string; open: number; by_percent: number[] }>;
}

export interface SuggestionExample {
  id: string;
  label_id: string;
  confidence: number;
  /** Its corners in shares of the crop. */
  outline: Array<[number, number]>;
}

export interface SuggestionExamples {
  /** Images with suggestions from this confidence up. */
  images: number;
  above: SuggestionExample[];
  below: SuggestionExample[];
}

export interface SuggestionDecision {
  action: 'accept' | 'reject';
  min_percent?: number;
  label_ids?: string[];
}

export const suggestionsApi = {
  async add(imageId: string, body: PredictionsCreate): Promise<PredictionsAnswer> {
    const response = await apiClient.post<ApiResponse<PredictionsAnswer>>(`/api/v1/images/${imageId}/predictions`, body);
    return response.data.data;
  },

  async summary(jobId: string | number): Promise<SuggestionSummary> {
    const response = await apiClient.get<ApiResponse<SuggestionSummary>>(`/api/v1/jobs/${jobId}/predictions`);
    return response.data.data;
  },

  async examples(jobId: string, minPercent: number, labelIds: readonly string[], signal?: AbortSignal): Promise<SuggestionExamples> {
    const params = new URLSearchParams([['min_percent', String(minPercent)], ...labelIds.map(id => ['label_id', id])]);
    const response = await apiClient.get<ApiResponse<SuggestionExamples>>(`/api/v1/jobs/${jobId}/predictions/examples`, { params, signal });
    return response.data.data;
  },

  /** The part of the picture around a suggestion. It needs the session, so show it with useAuthenticatedImage. */
  cropUrl: (jobId: string, id: string) => `${apiClient.defaults.baseURL}/api/v1/jobs/${jobId}/predictions/${id}/crop`,

  /** Accept or reject all that meet the conditions. The answer has what `reopen` needs to undo it. */
  async decide(jobId: string, decision: SuggestionDecision): Promise<{ ids: string[]; image_ids: string[] }> {
    const response = await apiClient.post<ApiResponse<{ ids: string[]; image_ids: string[] }>>(`/api/v1/jobs/${jobId}/predictions/decide`, decision);
    return response.data.data;
  },

  async reopen(jobId: string, ids: string[]): Promise<{ ids: string[]; image_ids: string[] }> {
    const opened: string[] = [];
    const images = new Set<string>();
    // The server takes 100,000 at a time. Repeating this after a failure does no harm.
    for (let start = 0; start < ids.length; start += 50_000) {
      const response = await apiClient.post<ApiResponse<{ ids: string[]; image_ids: string[] }>>(`/api/v1/jobs/${jobId}/predictions/reopen`, { ids: ids.slice(start, start + 50_000) });
      for (const id of response.data.data.ids) opened.push(id);
      for (const id of response.data.data.image_ids) images.add(id);
    }
    return { ids: opened, image_ids: [...images] };
  },
};

/** The classes of a whole image. Every answer has all questions of the image as they are afterwards. */
export const imageClassesApi = {
  async list(imageId: string, signal?: AbortSignal): Promise<ClassQuestion[]> {
    const response = await apiClient.get<ApiResponse<ClassQuestion[]>>(`/api/v1/images/${imageId}/classes`, { signal });
    return response.data.data;
  },

  /** Null takes the answer away. */
  async answer(imageId: string, questionId: string, tagId: string | null): Promise<ClassQuestion[]> {
    const response = await apiClient.put<ApiResponse<ClassQuestion[]>>(`/api/v1/images/${imageId}/classes/${questionId}`, { tag_id: tagId });
    return response.data.data;
  },

  /** Keeps what a model said as a suggestion, if the project has said what the model answers. */
  async suggest(imageId: string, body: { run: PredictionsCreate['run']; predicted_class: string; confidence: number | null }): Promise<ClassificationOutcome> {
    const response = await apiClient.post<ApiResponse<ClassificationOutcome>>(`/api/v1/images/${imageId}/class-suggestions`, body);
    return response.data.data;
  },

  async decide(imageId: string, suggestionId: string, action: 'accept' | 'reject'): Promise<ClassQuestion[]> {
    const response = await apiClient.post<ApiResponse<ClassQuestion[]>>(`/api/v1/images/${imageId}/class-suggestions/${suggestionId}`, { action });
    return response.data.data;
  },
};

/** What a set is made from: what the filters find, chosen boxes and polygons, or the images of a set that was kept. */
export type SetRequest =
  | { scope: { filters: ImageFilterContract; excluded_image_ids?: string[] } }
  | { object_ids: Array<{ kind: 'box' | 'polygon'; id: string }> }
  | { job_image_ids: string[] };

/** As in the list of a job's images. `matches` has the boxes and polygons that the filters asked for, or that were chosen. */
export interface SetImage extends ImageResponse {
  matches: string[];
}

export interface SetJob {
  id: number;
  sequence_number: number;
  status: string;
  is_archived: boolean;
  task_id: number;
  task_name: string;
  /** Whether the signed-in person may change its annotations. */
  can_edit: boolean;
}

/** Images out of any tasks and jobs of a project, with what the annotation page has to know of them. */
export interface ResolvedSet {
  images: SetImage[];
  jobs: SetJob[];
  labels: Label[];
  allowed_model_ids: string[] | null;
  model_settings: ProjectModelSettings;
  /** How many job images were found, also those above the limit. */
  total: number;
  skipped: { without_job: number; gone: number };
}

/** A temporary set that the project keeps, without its images. */
export interface SetList {
  /** The newest first, with those in the archive. */
  sets: SetInfo[];
  /** How many the project can have, with those in the archive. */
  limit: number;
  can_change_limit: boolean;
}

export interface SetInfo {
  id: string;
  project_id: number;
  name: string;
  image_count: number;
  /** How many of them came after it was made. */
  added_count: number;
  /** How many the signed-in person had on the screen. */
  opened_count: number;
  /** Null when that person is not here any more. */
  made_by: string | null;
  is_mine: boolean;
  /** Whether the signed-in person may archive, bring back and delete it. */
  can_manage: boolean;
  created_at: string;
  /** When its images or matches last became others. */
  changed_at: string;
  /** When it goes to the archive if nobody opens it. Null once it is there. */
  kept_until: string | null;
  archived_at: string | null;
}

export interface SetContent extends ResolvedSet {
  set: SetInfo;
  /** In the order of the set, each with what its matches have in common. */
  images: Array<SetImage & { why: string }>;
  /** The address of Explore it was made from, without the path. */
  explore: Record<string, unknown>;
  opened: string[];
  left_out: { without_job: number; over_limit: number };
}

/** What "Add to set" did. */
export interface SetAdded {
  set: SetInfo;
  /** To take it back. Null when nothing is new. */
  addition_id: number | null;
  images: number;
  objects: number;
  known: number;
  first_image_id: string | null;
  left_out: SetContent['left_out'];
}

/** Edits on the images of a set are saved in the job that the image is in, with `jobsApi.syncAnnotations`. */
export const setsApi = {
  async list(projectId: string): Promise<SetList> {
    const response = await apiClient.get<ApiResponse<SetList>>(`/api/v1/projects/${projectId}/sets`);
    return response.data.data;
  },

  async create(projectId: string, set: { request: SetRequest; name: string; why: string; explore: Record<string, unknown>; matches?: Record<string, string[]> }): Promise<SetInfo> {
    const response = await apiClient.post<ApiResponse<SetInfo>>(`/api/v1/projects/${projectId}/sets`, set);
    return response.data.data;
  },

  async read(projectId: string, setId: string): Promise<SetContent> {
    const response = await apiClient.get<ApiResponse<SetContent>>(`/api/v1/projects/${projectId}/sets/${setId}`);
    return response.data.data;
  },

  async info(projectId: string, setId: string): Promise<SetInfo> {
    const response = await apiClient.get<ApiResponse<SetInfo>>(`/api/v1/projects/${projectId}/sets/${setId}/info`);
    return response.data.data;
  },

  async archive(projectId: string, setId: string, isArchived: boolean): Promise<SetInfo> {
    const response = await apiClient.patch<ApiResponse<SetInfo>>(`/api/v1/projects/${projectId}/sets/${setId}`, { is_archived: isArchived });
    return response.data.data;
  },

  /** All of them or none. Only the lists: their images and annotations stay. */
  async deleteSeveral(projectId: string, setIds: string[]): Promise<void> {
    await apiClient.post(`/api/v1/projects/${projectId}/sets/delete`, { set_ids: setIds });
  },

  async setLimit(projectId: string, limit: number): Promise<number> {
    const response = await apiClient.put<ApiResponse<{ limit: number }>>(`/api/v1/projects/${projectId}/sets/limit`, { limit });
    return response.data.data.limit;
  },

  async add(projectId: string, setId: string, addition: { request: SetRequest; why: string }): Promise<SetAdded> {
    const response = await apiClient.post<ApiResponse<SetAdded>>(`/api/v1/projects/${projectId}/sets/${setId}/additions`, addition);
    return response.data.data;
  },

  async takeBack(projectId: string, setId: string, additionId: number): Promise<SetInfo> {
    const response = await apiClient.delete<ApiResponse<SetInfo>>(`/api/v1/projects/${projectId}/sets/${setId}/additions/${additionId}`);
    return response.data.data;
  },

  /** Counts images as opened by the signed-in person, and keeps the set out of the archive. */
  async opened(projectId: string, setId: string, imageIds: string[]): Promise<SetInfo> {
    const response = await apiClient.post<ApiResponse<SetInfo>>(`/api/v1/projects/${projectId}/sets/${setId}/opened`, { image_ids: imageIds });
    return response.data.data;
  },

  async resolve(projectId: string, request: SetRequest): Promise<ResolvedSet> {
    const response = await apiClient.post<ApiResponse<ResolvedSet>>(`/api/v1/projects/${projectId}/sets/resolve`, request);
    return response.data.data;
  },

  /** The annotations of up to 100 job images of any job of the project, in the order of their IDs. */
  async annotations(projectId: string, imageIds: string[]): Promise<ImageAnnotationsResponse[]> {
    const response = await apiClient.post<ApiResponse<ImageAnnotationsResponse[]>>(`/api/v1/projects/${projectId}/annotations/batch`, { image_ids: imageIds });
    return response.data.data;
  },
};

/** Which polygons of a project: of these tasks, of these jobs, of the images of a set, or without any of them all. */
export interface PolygonScope {
  task_ids?: number[];
  job_ids?: number[];
  job_image_ids?: string[];
  /** Approved jobs too, for those who may approve. */
  include_approved?: boolean;
}

export interface SimplifyPreview extends SimplifyCounts {
  /** The levels were worked out from a part of the polygons, because there are many. */
  is_estimate: boolean;
  approved_jobs: number;
  may_include_approved: boolean;
  /** What this user did last and can still undo. */
  last_run: { run_id: string; created_at: string; polygons: number } | null;
}

export interface SimplifyPart {
  /** Job images with a polygon that changed. */
  image_ids: string[];
  polygons: number;
  seen: number;
  points_before: number;
  points_after: number;
  /** Where to go on. Null when it is done. */
  next: string | null;
}

/** Takes points out of many polygons. A large scope takes several requests, and each of them is either done or not. */
export const simplifyApi = {
  async preview(projectId: string | number, scope: PolygonScope, tolerances: readonly number[], signal?: AbortSignal): Promise<SimplifyPreview> {
    const response = await apiClient.post<ApiResponse<SimplifyPreview>>(`/api/v1/projects/${projectId}/polygons/simplify/preview`, { ...scope, tolerances }, { signal });
    return response.data.data;
  },

  /** Every part of one run has the same `run_id`, and starts `after` the one before. */
  async part(projectId: string | number, scope: PolygonScope, body: { run_id: string; tolerance: number; after: string | null }): Promise<SimplifyPart> {
    const response = await apiClient.post<ApiResponse<SimplifyPart>>(`/api/v1/projects/${projectId}/polygons/simplify`, { ...scope, ...body });
    return response.data.data;
  },

  /** Puts a part of a run back. Repeat it until it is done. */
  async undoPart(projectId: string | number, runId: string): Promise<{ image_ids: string[]; restored: number; changed_since: number; left_approved: number; is_done: boolean }> {
    const response = await apiClient.post<ApiResponse<{ image_ids: string[]; restored: number; changed_since: number; left_approved: number; is_done: boolean }>>(`/api/v1/projects/${projectId}/polygons/simplify/undo`, { run_id: runId });
    return response.data.data;
  },
};

export const annotationsApi = {
  /**
   * Get all annotations for an image
   */
  async getForImage(imageId: string): Promise<ImageAnnotationsResponse> {
    const response = await apiClient.get<ApiResponse<ImageAnnotationsResponse>>(
      `/api/v1/images/${imageId}/annotations`
    );
    return response.data.data;
  },

  /** The same for up to 100 images of a job, in the order of their IDs. */
  async getForImages(jobId: number, imageIds: string[]): Promise<ImageAnnotationsResponse[]> {
    const response = await apiClient.post<ApiResponse<ImageAnnotationsResponse[]>>(
      `/api/v1/jobs/${jobId}/annotations/batch`,
      { image_ids: imageIds }
    );
    return response.data.data;
  },

  // ---- Detections (Bounding Boxes) ----

  /**
   * Create a single detection
   */
  async createDetection(imageId: string, data: DetectionCreate): Promise<DetectionResponse> {
    const response = await apiClient.post<ApiResponse<DetectionResponse>>(
      `/api/v1/images/${imageId}/annotations/detections`,
      data
    );
    return response.data.data;
  },

  /**
   * Create multiple detections in bulk
   */
  async createDetectionBulk(imageId: string, detections: DetectionCreate[]): Promise<DetectionResponse[]> {
    const response = await apiClient.post<ApiResponse<DetectionResponse[]>>(
      `/api/v1/images/${imageId}/annotations/detections/bulk`,
      { detections }
    );
    return response.data.data;
  },

  /**
   * Update a detection
   */
  async updateDetection(imageId: string, detectionId: string, data: DetectionUpdate): Promise<DetectionResponse> {
    const response = await apiClient.patch<ApiResponse<DetectionResponse>>(
      `/api/v1/images/${imageId}/annotations/detections/${detectionId}`,
      data
    );
    return response.data.data;
  },

  /**
   * Delete a detection
   */
  async deleteDetection(imageId: string, detectionId: string): Promise<void> {
    await apiClient.delete(`/api/v1/images/${imageId}/annotations/detections/${detectionId}`);
  },

  /**
   * Delete multiple detections in bulk
   */
  async deleteDetectionBulk(imageId: string, ids: string[]): Promise<{ deleted: number }> {
    const response = await apiClient.delete<ApiResponse<{ deleted: number }>>(
      `/api/v1/images/${imageId}/annotations/detections/bulk`,
      { data: { ids } }
    );
    return response.data.data;
  },

  // ---- Segmentations (Polygons) ----

  /**
   * Create a single segmentation
   */
  async createSegmentation(imageId: string, data: SegmentationCreate): Promise<SegmentationResponse> {
    const response = await apiClient.post<ApiResponse<SegmentationResponse>>(
      `/api/v1/images/${imageId}/annotations/segmentations`,
      data
    );
    return response.data.data;
  },

  /**
   * Create multiple segmentations in bulk
   */
  async createSegmentationBulk(imageId: string, segmentations: SegmentationCreate[]): Promise<SegmentationResponse[]> {
    const response = await apiClient.post<ApiResponse<SegmentationResponse[]>>(
      `/api/v1/images/${imageId}/annotations/segmentations/bulk`,
      { segmentations }
    );
    return response.data.data;
  },

  /**
   * Update a segmentation
   */
  async updateSegmentation(imageId: string, segId: string, data: SegmentationUpdate): Promise<SegmentationResponse> {
    const response = await apiClient.patch<ApiResponse<SegmentationResponse>>(
      `/api/v1/images/${imageId}/annotations/segmentations/${segId}`,
      data
    );
    return response.data.data;
  },

  /**
   * Delete a segmentation
   */
  async deleteSegmentation(imageId: string, segId: string): Promise<void> {
    await apiClient.delete(`/api/v1/images/${imageId}/annotations/segmentations/${segId}`);
  },
};

export default apiClient;
