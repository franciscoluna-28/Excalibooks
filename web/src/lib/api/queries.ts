"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";
import type { components } from "./schema";

export type Me = components["schemas"]["Me"];
export type Notebook = components["schemas"]["Notebook"];
export type NotebookPage = components["schemas"]["NotebookPage"];

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function errorMessage(error: unknown, response: Response): string {
  const message = (error as { error?: string } | undefined)?.error;
  return message ?? `Request failed (${response.status})`;
}

function assertOk<T>(
  data: T | undefined,
  error: unknown,
  response: Response,
): T {
  if (!response.ok || data === undefined) {
    throw new ApiError(response.status, errorMessage(error, response));
  }
  return data;
}

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const { data, error, response } = await api.GET("/me");
      return assertOk(data, error, response);
    },
  });
}

export function useNotebookPage(notebookID: string, pageNumber: number) {
  return useQuery({
    queryKey: ["page", notebookID, pageNumber],
    enabled: Boolean(notebookID),
    queryFn: async () => {
      const { data, error, response } = await api.GET(
        "/notebooks/{notebookID}/pages/{pageNumber}",
        { params: { path: { notebookID, pageNumber } } },
      );
      return assertOk(data, error, response);
    },
  });
}

export function useCreateNotebook() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (displayName: string) => {
      const { data, error, response } = await api.POST("/notebooks", {
        body: { display_name: displayName },
      });
      return assertOk(data, error, response);
    },
    onSuccess: (notebook) => {
      queryClient.setQueryData(["notebook", notebook.notebook_id], notebook);
    },
  });
}

export function useUpdateNotebookPage(notebookID: string, pageNumber: number) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (content: Record<string, unknown>) => {
      const { data, error, response } = await api.PUT(
        "/notebooks/{notebookID}/pages/{pageNumber}",
        {
          params: { path: { notebookID, pageNumber } },
          body: { content },
        },
      );
      return assertOk(data, error, response);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["page", notebookID, pageNumber],
      });
    },
  });
}

export type UploadImageResponse = components["schemas"]["UploadImageResponse"];

export async function uploadNotebookImage(
  notebookID: string,
  pageNumber: number,
  file: Blob,
  filename: string,
): Promise<UploadImageResponse> {
  const formData = new FormData();
  formData.append("file", file, filename);

  const response = await fetch(
    `/api/notebooks/${encodeURIComponent(notebookID)}/pages/${pageNumber}/images`,
    { method: "POST", body: formData },
  );
  const payload = (await response.json().catch(() => null)) as
    | UploadImageResponse
    | { error?: string }
    | null;

  if (!response.ok) {
    const message = (payload as { error?: string } | null)?.error;
    throw new ApiError(
      response.status,
      message ?? `Image upload failed (${response.status})`,
    );
  }

  return payload as UploadImageResponse;
}

export async function setNotebookImageDeleted(
  notebookID: string,
  pageNumber: number,
  imageID: string,
  deleted: boolean,
): Promise<void> {
  const { error, response } = await api.PATCH(
    "/notebooks/{notebookID}/pages/{pageNumber}/images/{imageID}",
    {
      params: { path: { notebookID, pageNumber, imageID } },
      body: { deleted },
    },
  );

  if (!response.ok) {
    throw new ApiError(response.status, errorMessage(error, response));
  }
}
