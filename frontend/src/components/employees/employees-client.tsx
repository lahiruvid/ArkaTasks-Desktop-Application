"use client";

import { useCallback, useEffect, useState } from "react";
import { Archive, Pencil, Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/ui/notice";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  addEmployee,
  archiveEmployee,
  createId,
  getActiveEmployees,
  readStoreSnapshot,
  unarchiveEmployee,
  updateEmployee,
  SYNC_EVENT,
} from "@/lib/store";
import { removeEmployeeAccess, saveEmployeeAccess } from "@/lib/access-list";
import { normalizeEmail } from "@/lib/store";
import type { Employee } from "@/types/database";

const AUTO_COLORS = [
  "#0d9488",
  "#0891b2",
  "#7c3aed",
  "#dc2626",
  "#ea580c",
  "#2563eb",
  "#059669",
  "#db2777",
  "#ca8a04",
  "#4f46e5",
  "#0e7490",
  "#b45309",
  "#be123c",
  "#15803d",
  "#6d28d9",
];

const emptyForm = { name: "", phone: "", email: "" };

/** Name, phone and Gmail: the same fields for adding and editing. */
function EmployeeFields({
  form,
  onChange,
  emailInvalid,
}: {
  form: typeof emptyForm;
  onChange: (next: typeof emptyForm) => void;
  emailInvalid: boolean;
}) {
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="employee-name">Full name</Label>
        <Input
          id="employee-name"
          value={form.name}
          onChange={(e) => onChange({ ...form, name: e.target.value })}
          autoComplete="off"
          required
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="employee-phone">Phone</Label>
          <Input
            id="employee-phone"
            type="tel"
            value={form.phone}
            onChange={(e) => onChange({ ...form, phone: e.target.value })}
            aria-describedby="employee-phone-help"
            autoComplete="off"
          />
          <p id="employee-phone-help" className="text-xs text-slate-600">
            With country code, for example 393331234567.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="employee-email">Gmail (sign-in)</Label>
          <Input
            id="employee-email"
            type="email"
            placeholder="name@gmail.com"
            value={form.email}
            onChange={(e) => onChange({ ...form, email: e.target.value })}
            aria-invalid={emailInvalid}
            aria-describedby="employee-email-help"
            autoComplete="off"
          />
          <p
            id="employee-email-help"
            className={
              emailInvalid ? "text-xs text-red-700" : "text-xs text-slate-600"
            }
          >
            {emailInvalid
              ? "Enter a full email address, for example name@gmail.com."
              : "Leave empty if they do not use the app."}
          </p>
        </div>
      </div>
    </>
  );
}

export function EmployeesClient() {
  const [items, setItems] = useState<Employee[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editId, setEditId] = useState("");
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeId, setRemoveId] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [archived, setArchived] = useState<Employee[]>([]);
  const [accessNote, setAccessNote] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const emailInvalid =
    form.email.trim() !== "" && normalizeEmail(form.email) === null;

  const sync = useCallback(() => {
    setItems(getActiveEmployees());
    setArchived(readStoreSnapshot().employees.filter((e) => e.archived));
  }, []);

  useEffect(() => {
    sync();
    window.addEventListener(SYNC_EVENT, sync);
    return () => window.removeEventListener(SYNC_EVENT, sync);
  }, [sync]);

  const openEdit = (employee: Employee) => {
    setAddOpen(false);
    setEditId(employee.id);
    setForm({
      name: employee.name,
      phone: employee.phone ?? "",
      email: employee.email ?? "",
    });
    setEditOpen(true);
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || emailInvalid) return;
    const employee: Employee = {
      id: createId("e"),
      name: form.name.trim(),
      phone: form.phone.trim() || null,
      email: normalizeEmail(form.email),
      color_code: AUTO_COLORS[items.length % AUTO_COLORS.length],
    };
    addEmployee(employee);
    setAddOpen(false);
    setForm(emptyForm);
    sync();
    void saveEmployeeAccess(employee).then(setAccessNote);
  };

  const handleEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editId || !form.name.trim() || emailInvalid) return;
    const previousEmail = items.find((x) => x.id === editId)?.email ?? null;
    const patch = {
      name: form.name.trim(),
      phone: form.phone.trim() || null,
      email: normalizeEmail(form.email),
    };
    updateEmployee(editId, patch);
    void saveEmployeeAccess({ id: editId, ...patch }, previousEmail).then(
      setAccessNote
    );
    setEditOpen(false);
    setEditId("");
    setForm(emptyForm);
    sync();
  };

  const handleRemove = () => {
    if (!removeId) return;
    archiveEmployee(removeId);
    void removeEmployeeAccess(removeId).then(setAccessNote);
    setRemoveId("");
    setRemoveOpen(false);
    sync();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employees"
        description="Your cleaners. The Gmail address is how they sign in; the phone is for WhatsApp."
        actions={
          <>
            <Button
              onClick={() => {
                setEditOpen(false);
                setEditId("");
                setForm(emptyForm);
                setAddOpen(true);
              }}
              className="gap-2"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Add employee
            </Button>
            <Button
              variant="outline"
              onClick={() => setRemoveOpen(true)}
              disabled={items.length === 0}
              className="gap-2 text-red-700"
            >
              <Archive className="h-4 w-4" aria-hidden />
              Archive cleaner
            </Button>
          </>
        }
      />

      {accessNote ? (
        <Notice tone={accessNote.ok ? "success" : "error"}>
          {accessNote.message}
        </Notice>
      ) : null}

      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((e) => (
          <li
            key={e.id}
            className="flex items-center gap-3 rounded-xl border bg-white p-4 shadow-sm"
          >
            <div
              aria-hidden
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 bg-white text-lg font-bold text-slate-900"
              style={{ borderColor: e.color_code }}
            >
              {e.name.charAt(0)}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="truncate font-semibold text-slate-900">
                {e.name}
              </h2>
              <p className="truncate text-sm text-slate-600">
                {e.phone ?? "No phone"}
              </p>
              {e.email ? (
                <p className="truncate text-sm text-slate-600">{e.email}</p>
              ) : (
                <p className="text-sm font-medium text-amber-800">
                  No Gmail: cannot sign in
                </p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0 gap-1"
              onClick={() => openEdit(e)}
              aria-label={`Edit ${e.name}`}
            >
              <Pencil className="h-4 w-4" aria-hidden />
              Edit
            </Button>
          </li>
        ))}
      </ul>

      {items.length === 0 && (
        <div className="rounded-xl border border-dashed bg-white p-10 text-center text-slate-600">
          No employees yet. Add your cleaners to start.
        </div>
      )}

      {archived.length > 0 ? (
        <section className="space-y-3 rounded-xl border bg-white p-4 shadow-sm">
          <h2 className="font-semibold text-slate-800">Archived cleaners</h2>
          <p className="text-sm text-slate-600">
            Past/today: view only. Tomorrow+: only nights they were already
            ticked (you can untick to clear). Reports keep names.
          </p>
          <ul className="space-y-2">
            {archived.map((e) => (
              <li
                key={e.id}
                className="flex items-center justify-between gap-3 text-sm"
              >
                <span className="min-w-0 truncate text-base text-slate-800">
                  {e.name}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    unarchiveEmployee(e.id);
                    sync();
                    void saveEmployeeAccess(e).then(setAccessNote);
                  }}
                >
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add employee</DialogTitle>
            <DialogDescription>
              The Gmail address is how they sign in (Google). The phone is for
              display and WhatsApp only.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAdd} className="space-y-4">
            <EmployeeFields
              form={form}
              onChange={setForm}
              emailInvalid={emailInvalid}
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={emailInvalid}>
                Add employee
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editOpen}
        onOpenChange={(open) => {
          setEditOpen(open);
          if (!open) {
            setEditId("");
            setForm(emptyForm);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit employee</DialogTitle>
            <DialogDescription>
              Update name, phone or Gmail. The Gmail address is the Google
              sign-in; the phone is for display and WhatsApp.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEdit} className="space-y-4">
            <EmployeeFields
              form={form}
              onChange={setForm}
              emailInvalid={emailInvalid}
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!form.name.trim() || emailInvalid}
              >
                Save changes
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={removeOpen} onOpenChange={setRemoveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archive cleaner</DialogTitle>
            <DialogDescription>
              Soft-archive only — not permanently deleted. Past/today stay on
              the schedule (view only). Tomorrow+ only where already ticked (you
              can untick). Report names are kept. Restore anytime below.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Select value={removeId || undefined} onValueChange={setRemoveId}>
              <SelectTrigger aria-label="Cleaner to archive">
                <SelectValue placeholder="Select employee" />
              </SelectTrigger>
              <SelectContent>
                {items.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRemoveOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleRemove}
                disabled={!removeId}
              >
                Archive
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
