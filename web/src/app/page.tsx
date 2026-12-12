"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useCreateNotebook, useMe } from "@/lib/api/queries";

export default function Home() {
  const router = useRouter();
  const me = useMe();
  const createNotebook = useCreateNotebook();
  const [displayName, setDisplayName] = useState("");

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = displayName.trim();
    if (!name) return;

    createNotebook.mutate(name, {
      onSuccess: (notebook) =>
        router.push(`/notebooks/${notebook.notebook_id}`),
    });
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-8 px-4 py-16">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Excalibooks</h1>
        <p className="text-sm text-muted-foreground">
          Signed in as {me.data?.user_id ?? "…"}
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>New notebook</CardTitle>
          <CardDescription>
            Every notebook starts with 200 pages.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="display-name">Name</FieldLabel>
                <Input
                  id="display-name"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="Math notes"
                  maxLength={255}
                />
              </Field>
              <Field>
                <Button
                  type="submit"
                  disabled={createNotebook.isPending || !displayName.trim()}
                >
                  {createNotebook.isPending ? "Creating…" : "Create notebook"}
                </Button>
                {createNotebook.error ? (
                  <p className="text-sm text-destructive">
                    {createNotebook.error.message}
                  </p>
                ) : null}
              </Field>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
