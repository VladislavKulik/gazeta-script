import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useEditor, type RightTab } from '@/store/editor'
import { ChatTab } from './ChatTab'
import { CheckTab } from './CheckTab'
import { VersionsTab } from './VersionsTab'

/** Правая панель — стабильные вкладки Чат / Перевірка / Версії */
export function RightPanel() {
  const rtab = useEditor(s => s.rtab)
  const setRtab = useEditor(s => s.setRtab)
  const nMsg = useEditor(s => s.messages.length)
  const nBad = useEditor(s => s.check.filter(x => x.level !== 'info').length)

  return (
    <>
      <div className="border-b border-line p-2">
        <Tabs value={rtab} onValueChange={v => setRtab(v as RightTab)}>
          <TabsList className="w-full">
            <TabsTrigger value="chat">
              Чат {nMsg > 0 && <span className="text-xs text-fg-3 tabular-nums">{nMsg}</span>}
            </TabsTrigger>
            <TabsTrigger value="check">
              Перевірка {nBad > 0 && <span className="text-xs text-warn tabular-nums">{nBad}</span>}
            </TabsTrigger>
            <TabsTrigger value="versions">Версії</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      {rtab === 'chat' ? <ChatTab /> : rtab === 'check' ? <CheckTab /> : <VersionsTab />}
    </>
  )
}
