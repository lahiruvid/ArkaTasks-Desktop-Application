"use client";

import { useCallback, useEffect, useState } from "react";
import { Archive, Pencil, Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { ArchivedList } from "@/components/ui/archived-list";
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
import { SearchPicker } from "@/components/ui/search-picker";
import { createId, normalizeEmail } from "@/lib/records";
import {
  addEmployee,
  archiveEmployee,
  getActiveEmployees,
  readStoreSnapshot,
  unarchiveEmployee,
  updateEmployee,
  SYNC_EVENT,
} from "@/lib/store";
import {
  gmailRefusal,
  removeEmployeeAccess,
  saveEmployeeAccess,
} from "@/lib/access-list";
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
  emailError,
}: {
  form: typeof emptyForm;
  onChange: (next: typeof emptyForm) => void;
  /** Why this Gmail cannot be saved. Null: it can. */
  emailError: string | null;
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
            aria-invalid={!!emailError}
            aria-describedby="employee-email-help"
            autoComplete="off"
          />
          <p
            id="employee-email-help"
            // Not while the owner is still typing the address.
            role={
              emailError && normalizeEmail(form.email) ? "alert" : undefined
            }
            className={
              emailError ? "text-xs text-red-700" : "text-xs text-slate-600"
            }
          >
            {emailError ?? "Leave empty if they do not use the app."}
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
  /** Why the Gmail in the form was not accepted when the owner wanted to save it. */
  const [refusal, setRefusal] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);

  const changeForm = (next: typeof emptyForm) => {
    if (next.email !== form.email) setRefusal(null);
    setForm(next);
  };
  const fields = (
    <EmployeeFields
      form={form}
      onChange={changeForm}
      emailError={
        emailInvalid
          ? "Enter a full email address, for example name@gmail.com."
          : refusal
      }
    />
  );
  const canSave = !!form.name.trim() && !emailInvalid && !isChecking;
  const isGmailAccepted = async (): Promise<boolean> => {
    setIsChecking(true);
    const reason = await gmailRefusal(normalizeEmail(form.email));
    setIsChecking(false);
    setRefusal(reason);
    return !reason;
  };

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
    setRefusal(null);
    setEditId(employee.id);
    setForm({
      name: employee.name,
      phone: employee.phone ?? "",
      email: employee.email ?? "",
    });
    setEditOpen(true);
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave || !(await isGmailAccepted())) return;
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

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editId || !canSave || !(await isGmailAccepted())) return;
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
              onlineOnly
              onClick={() => {
                setEditOpen(false);
                setEditId("");
                setForm(emptyForm);
                setRefusal(null);
                setAddOpen(true);
              }}
              className="gap-2"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Add employee
            </Button>
            <Button
              variant="outline"
              onlineOnly
              onClick={() => setRemoveOpen(true)}
              disabled={items.length === 0}
              className="gap-2 text-red-700"
            >
              <Archive className="h-4 w-4" aria-hidden />
              Archive employee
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

      <ArchivedList
        kind="employee"
        items={archived.map((e) => ({
          id: e.id,
          name: e.name,
          searchText: `${e.name} ${e.phone ?? ""} ${e.email ?? ""}`,
        }))}
        onRestore={(id) => {
          const employee = archived.find((e) => e.id === id);
          unarchiveEmployee(id);
          sync();
          if (employee) void saveEmployeeAccess(employee).then(setAccessNote);
        }}
      />

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add employee</DialogTitle>
            <DialogDescription>
              The Gmail address is how they sign in (Google). The phone is for
              display and WhatsApp only.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleAdd(e)} className="space-y-4">
            {fields}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                onlineOnly
                disabled={emailInvalid || isChecking}
              >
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
          <form onSubmit={(e) => void handleEdit(e)} className="space-y-4">
            {fields}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" onlineOnly disabled={!canSave}>
                Save changes
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={removeOpen} onOpenChange={setRemoveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archive employee</DialogTitle>
            <DialogDescription>
              The employee leaves the Schedule and can&apos;t sign in any more.
              Past jobs and reports stay. Days that already have this employee
              stay too. You can restore the employee below.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <SearchPicker
              label="Employee to archive"
              placeholder="Choose an employee"
              value={removeId}
              onChange={setRemoveId}
              items={items}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRemoveOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onlineOnly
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
