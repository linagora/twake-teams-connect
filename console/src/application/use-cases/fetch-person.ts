import type { ConsoleApi } from '@/application/ports/console-api';
import type { Person } from '@/domain/person';

export function fetchPerson(api: ConsoleApi): Promise<Person> {
	return api.fetchPerson();
}
