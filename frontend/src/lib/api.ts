import axios from "axios";

export const cloudflare = import.meta.env.MODE === "cloudflare";

const api = axios.create({
  baseURL: cloudflare ? "/api" : import.meta.env.VITE_API_URL || "/api",
});

api.interceptors.request.use((config) => {
  if (cloudflare) return config;
  const token = localStorage.getItem("token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (cloudflare && error.response?.status === 401 && !error.config?.url?.startsWith("/auth/")) {
      window.location.replace("/login");
    }
    if (!cloudflare && error.response?.status === 401 && error.config?.headers?.Authorization) {
      localStorage.removeItem("token");
      window.location.href = "/login";
    }
    return Promise.reject(error);
  },
);

export function errorMessage(error: unknown, fallback: string) {
  return axios.isAxiosError(error) && typeof error.response?.data?.error === "string"
    ? error.response.data.error
    : fallback;
}

export default api;
