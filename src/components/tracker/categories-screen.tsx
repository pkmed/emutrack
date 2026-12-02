'use client'

import { useState } from 'react'
import { ArrowLeft, Check, Pencil, Plus, Tags, Trash2, X } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { nextCategoryColor } from '@/lib/tracker/colors'
import { newId, type Category, type TrackedRepo } from '@/lib/tracker/types'

/** New or edited category fields. */
export interface CategoryDraft {
  id: string
  name: string
  color: string
}

interface CategoriesScreenProps {
  categories: Category[]
  repos: TrackedRepo[]
  onBack: () => void
  onSave: (draft: CategoryDraft) => Promise<void>
  onDelete: (id: string) => Promise<void>
}

function duplicateName(categories: Category[], name: string, ignoreId: string | null): Category | null {
  const needle = name.trim().toLowerCase()
  return categories.find((c) => c.id !== ignoreId && c.name.toLowerCase() === needle) ?? null
}

function colorInputClasses(): string {
  return 'h-9 w-12 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-1'
}

export function CategoriesScreen({ categories, repos, onBack, onSave, onDelete }: CategoriesScreenProps) {
  const [addOpen, setAddOpen] = useState(false)
  const [addName, setAddName] = useState('')
  const [addColor, setAddColor] = useState('#22c55e')
  const [editId, setEditId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editColor, setEditColor] = useState('#22c55e')
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null)
  const [saving, setSaving] = useState(false)

  const openAdd = () => {
    setAddName('')
    setAddColor(nextCategoryColor(categories.length))
    setAddOpen(true)
  }

  const openEdit = (category: Category) => {
    setEditId(category.id)
    setEditName(category.name)
    setEditColor(category.color)
  }

  const cancelEdit = () => setEditId(null)

  const addDuplicate = addOpen ? duplicateName(categories, addName, null) : null
  const addError =
    addName.trim().length === 0
      ? null
      : addDuplicate
        ? `A category named "${addDuplicate.name}" already exists.`
        : null
  const canAdd = addName.trim().length > 0 && !addDuplicate && !saving

  const editDuplicate = editId ? duplicateName(categories, editName, editId) : null
  const editError =
    editName.trim().length === 0
      ? null
      : editDuplicate
        ? `A category named "${editDuplicate.name}" already exists.`
        : null
  const canEditSave = editId !== null && editName.trim().length > 0 && !editDuplicate && !saving

  const submitAdd = async () => {
    if (!canAdd) return
    setSaving(true)
    try {
      await onSave({ id: newId(), name: addName.trim(), color: addColor })
      setAddOpen(false)
    } finally {
      setSaving(false)
    }
  }

  const submitEdit = async () => {
    if (!canEditSave || editId === null) return
    setSaving(true)
    try {
      await onSave({ id: editId, name: editName.trim(), color: editColor })
      setEditId(null)
    } finally {
      setSaving(false)
    }
  }

  const affectedRepos = deleteTarget ? repos.filter((r) => r.categoryId === deleteTarget.id) : []

  return (
    <div className="py-4">
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back to main screen">
            <ArrowLeft className="h-5 w-5" aria-hidden />
          </Button>
          <h1 className="text-lg font-semibold">Categories</h1>
        </div>
        <Button size="sm" onClick={openAdd}>
          <Plus className="h-4 w-4" aria-hidden />
          Add
        </Button>
      </div>

      {categories.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
            <Tags className="h-8 w-8 text-muted-foreground" aria-hidden />
            <p className="max-w-sm text-sm text-muted-foreground">
              No categories yet. Create one to group your repositories into tabs on the main
              screen — for example Emulators, Drivers or Tools.
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Configured categories">
          {categories.map((category) => {
            const count = repos.filter((r) => r.categoryId === category.id).length
            const editing = editId === category.id
            return (
              <li key={category.id}>
                <Card
                  className="border-l-4"
                  style={{ borderLeftColor: category.color }}
                >
                  <CardContent className="flex items-center justify-between gap-3 p-4">
                    {editing ? (
                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <Input
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            aria-label="Category name"
                            autoFocus
                          />
                          <input
                            type="color"
                            value={editColor}
                            onChange={(e) => setEditColor(e.target.value)}
                            className={colorInputClasses()}
                            aria-label="Category color"
                          />
                        </div>
                        {editError ? <p className="text-sm text-destructive">{editError}</p> : null}
                        <div className="flex gap-1">
                          <Button
                            size="sm"
                            onClick={() => void submitEdit()}
                            disabled={!canEditSave}
                            aria-label={`Save changes to ${category.name}`}
                          >
                            <Check className="h-4 w-4" aria-hidden />
                            Save
                          </Button>
                          <Button size="sm" variant="outline" onClick={cancelEdit}>
                            <X className="h-4 w-4" aria-hidden />
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="min-w-0">
                          <p className="truncate font-medium">{category.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {count === 0
                              ? 'No repositories'
                              : `${count} ${count === 1 ? 'repository' : 'repositories'}`}
                          </p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => openEdit(category)}
                            aria-label={`Edit ${category.name}`}
                          >
                            <Pencil className="h-4 w-4" aria-hidden />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="text-destructive hover:text-destructive"
                            onClick={() => setDeleteTarget(category)}
                            aria-label={`Delete ${category.name}`}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </Button>
                        </div>
                      </>
                    )}
                  </CardContent>
                </Card>
              </li>
            )
          })}
        </ul>
      )}

      {/* Add category */}
      <Dialog open={addOpen} onOpenChange={(open) => !open && setAddOpen(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add category</DialogTitle>
            <DialogDescription>
              Categories appear as tabs on the main screen and group your repositories.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="category-name">Category name</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="category-name"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  placeholder="Emulators"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void submitAdd()
                  }}
                  autoFocus
                />
                <input
                  type="color"
                  value={addColor}
                  onChange={(e) => setAddColor(e.target.value)}
                  className={colorInputClasses()}
                  aria-label="Category color"
                />
              </div>
              {addError ? <p className="text-sm text-destructive">{addError}</p> : null}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              Close
            </Button>
            <Button onClick={() => void submitAdd()} disabled={!canAdd}>
              {saving ? 'Saving…' : 'Add'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation with affected repositories */}
      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete category?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                {affectedRepos.length === 0 ? (
                  <p>
                    &quot;{deleteTarget?.name}&quot; is not used by any repository. This cannot be
                    undone.
                  </p>
                ) : (
                  <>
                    <p>
                      {affectedRepos.length}{' '}
                      {affectedRepos.length === 1 ? 'repository uses' : 'repositories use'}{' '}
                      &quot;{deleteTarget?.name}&quot;. Those repos are now uncategorized:
                    </p>
                    <ul className="scrollbar-thin mt-2 flex max-h-40 flex-col gap-1 overflow-y-auto rounded-md bg-muted/60 p-3">
                      {affectedRepos.map((repo) => (
                        <li key={repo.id} className="truncate text-sm">
                          {repo.name}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2">The repositories themselves are not deleted.</p>
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={async () => {
                if (deleteTarget) await onDelete(deleteTarget.id)
                setDeleteTarget(null)
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
