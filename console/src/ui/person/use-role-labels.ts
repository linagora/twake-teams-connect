import type { Person, Role } from '@/domain/person';
import type { MessageKey } from '@/ui/i18n/messages';
import { useMessages } from '@/ui/i18n/use-messages';

const ROLE_KEYS: Readonly<Record<Role, MessageKey>> = {
	'platform-admin': 'roles.platformAdmin',
	'organization-admin': 'roles.organizationAdmin'
};

export function useRoleLabels(person: Person): string {
	const { t } = useMessages();
	return person.roles.map((role) => t(ROLE_KEYS[role])).join(', ');
}
