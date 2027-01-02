import { buttonVariants } from '@/components/ui/button-variants'

export const dialogButton = {
  cancel: buttonVariants({ variant: 'outline' }),
  confirm: buttonVariants(),
  danger: buttonVariants({ variant: 'destructive' }),
}
