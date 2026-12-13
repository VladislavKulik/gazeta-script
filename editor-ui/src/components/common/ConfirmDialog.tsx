import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useEditor } from '@/store/editor'

/** Стилизованный confirm() — вызывается через useEditor.getState().confirm(...) */
export function ConfirmDialog() {
  const req = useEditor(s => s.confirmReq)
  const close = (v: boolean) => {
    req?.resolve(v)
    useEditor.setState({ confirmReq: null })
  }
  return (
    <Dialog open={!!req} onOpenChange={o => !o && close(false)}>
      <DialogContent className="max-w-[420px]" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{req?.title}</DialogTitle>
          <DialogDescription>{req?.text}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)}>
            Скасувати
          </Button>
          <Button variant={req?.danger ? 'destructive' : 'default'} autoFocus onClick={() => close(true)}>
            {req?.ok}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
