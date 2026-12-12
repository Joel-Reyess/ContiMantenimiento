import type { ApiResponse } from '@/interfaces';
import { esErrorDeRed, MENSAJE_ENVIO_ARCHIVO, MENSAJE_SIN_RESPUESTA } from '@/lib/archivos';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  body?: unknown;
  headers?: Record<string, string>;
  skipAuth?: boolean;
}

class HttpClient {
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  private getToken(): string | null {
    return localStorage.getItem('token');
  }

  private async handleResponse<T>(response: Response): Promise<ApiResponse<T>> {
    if (response.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.href = '/login';
      throw new Error('Sesión expirada');
    }

    const contentType = response.headers.get('content-type');

    // "json" cubre también application/problem+json (errores de validación automáticos de ASP.NET)
    if (contentType?.includes('json')) {
      const data = await response.json();
      if (!response.ok && data && typeof data === 'object' && data.success === undefined) {
        // Formato de ASP.NET: { title, errors: { Campo: ["mensaje"] } } -> mensaje legible en vez de "Error 400"
        const errores = data.errors && typeof data.errors === 'object'
          ? (Object.values(data.errors) as unknown[]).flat().filter((e): e is string => typeof e === 'string')
          : [];
        return {
          success: false,
          message: errores.length > 0 ? errores.join(' ') : (data.message || data.title || `Error ${response.status}`),
          errors: errores,
          data: null as T
        };
      }
      return data as ApiResponse<T>;
    }

    if (!response.ok) {
      return {
        success: false,
        message: response.status === 403
          ? 'No tienes permiso para realizar esta acción.'
          : `Error ${response.status}: ${response.statusText}`,
        data: null as T
      };
    }

    return {
      success: true,
      message: 'Operación exitosa',
      data: null as T
    };
  }

  async request<T>(endpoint: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    const { method = 'GET', body, headers = {}, skipAuth = false } = options;

    const requestHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...headers
    };

    if (!skipAuth) {
      const token = this.getToken();
      if (token) {
        requestHeaders['Authorization'] = `Bearer ${token}`;
      }
    }

    const config: RequestInit = {
      method,
      headers: requestHeaders
    };

    if (body && method !== 'GET') {
      config.body = JSON.stringify(body);
    }

    try {
      const response = await fetch(`${this.baseUrl}${endpoint}`, config);
      return await this.handleResponse<T>(response);
    } catch (error) {
      console.error('Error en la petición:', error);
      return {
        success: false,
        // Sin respuesta del servidor el navegador solo dice "Failed to fetch"
        message: esErrorDeRed(error) ? MENSAJE_SIN_RESPUESTA : error instanceof Error ? error.message : 'Error de conexión',
        data: null as T
      };
    }
  }

  async get<T>(endpoint: string, skipAuth = false): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, { method: 'GET', skipAuth });
  }

  async post<T>(endpoint: string, body?: unknown, skipAuth = false): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, { method: 'POST', body, skipAuth });
  }

  async put<T>(endpoint: string, body?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, { method: 'PUT', body });
  }

  async patch<T>(endpoint: string, body?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, { method: 'PATCH', body });
  }

  async delete<T>(endpoint: string): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, { method: 'DELETE' });
  }

  /** Envía un formulario con archivos (POST por defecto; PUT para editar, p. ej. pólizas) */
  async uploadFile<T>(endpoint: string, formData: FormData, method: 'POST' | 'PUT' = 'POST'): Promise<ApiResponse<T>> {
    const token = this.getToken();
    const headers: Record<string, string> = {};

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    try {
      const response = await fetch(`${this.baseUrl}${endpoint}`, {
        method,
        headers,
        body: formData
      });
      const contentType = response.headers.get('content-type') || '';

      if (contentType.includes('application/json')) {
        const parsed = await response.json();
        // Si el backend no envía ApiResponse, envolvemos
        if (parsed && typeof parsed === 'object' && parsed.success !== undefined) {
          return parsed as ApiResponse<T>;
        }
        if (response.ok) {
          return { success: true, message: 'OK', data: parsed as T };
        }
        return { success: false, message: 'Error al subir archivo', data: null as T };
      }

      if (!response.ok) {
        return { success: false, message: `Error ${response.status}: ${response.statusText}`, data: null as T };
      }

      return { success: true, message: 'OK', data: null as T };
    } catch (error) {
      console.error('Error al subir archivo:', error);
      return {
        success: false,
        // "Failed to fetch": sin respuesta del servidor o el archivo cambió en el disco después de elegirlo
        message: esErrorDeRed(error) ? MENSAJE_ENVIO_ARCHIVO : error instanceof Error ? error.message : 'Error al subir archivo',
        data: null as T
      };
    }
  }
}

export const httpClient = new HttpClient(API_BASE_URL);
export default httpClient;
