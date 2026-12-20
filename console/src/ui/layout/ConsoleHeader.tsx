import type { ReactElement } from 'react';

import { Icon, Logout } from '@linagora/twake-icons';
import { Button, Typography } from '@linagora/twake-mui';

import { computeDisplayName, type Person } from '@/domain/person';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { useRoleLabels } from '@/ui/person/use-role-labels';
import { useUseCases } from '@/ui/use-cases-context';

export interface ConsoleHeaderProps {
	readonly person: Person;
}

// The banner: the console's name, who is signed in, and how to sign out.
export function ConsoleHeader({ person }: ConsoleHeaderProps): ReactElement {
	const { t } = useMessages();
	const { signOut } = useUseCases();
	const roles = useRoleLabels(person);
	return (
		<div className="u-flex u-flex-items-center u-flex-justify-between u-flex-wrap">
			<Typography component="p" variant="h6">
				{t('app.name')}
			</Typography>
			<div className="u-flex u-flex-items-center u-flex-wrap">
				<Typography component="p" className="u-mr-1" data-testid="person-name">
					{t('common.signedInAs', { name: computeDisplayName(person) })}
				</Typography>
				{roles === '' ? null : (
					<Typography component="p" className="u-mr-1" data-testid="person-role">
						{roles}
					</Typography>
				)}
				<Button
					variant="outlined"
					startIcon={<Icon icon={Logout} />}
					data-testid="sign-out"
					onClick={(event) => {
						void signOut(readInputKind(event));
					}}
				>
					{t('common.signOut')}
				</Button>
			</div>
		</div>
	);
}
