import { Skeleton } from '../../components/index.ts'
import { ReceiptDrop } from '../ReceiptDrop/ReceiptDrop.tsx'
import type { Reader } from './useReader.ts'
import { WhatIsSent } from './WhatIsSent.tsx'

/**
 * The place to add a receipt, with what is sent of it. It opens once the server has said whether receipts are read: a
 * receipt that left before would leave without that text, and would never be read.
 */
export function ReceiptToRead({ reader, onFile }: { reader: Reader; onFile: (file: File) => void }) {
  if (!reader.isAnswered) return <Skeleton shape="block" height={220} />
  return (
    <>
      <ReceiptDrop onFiles={([file]) => file && onFile(file)} />
      <WhatIsSent status={reader.status} />
    </>
  )
}
