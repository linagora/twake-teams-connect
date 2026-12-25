import { describe, expect, it } from 'vitest';

import {
	listAccountsLeft,
	listChangesWaiting,
	listDeparturesToRemove,
	listGuestsToOffer,
	type RecordedAccount
} from '../src/platform/connections/changes.js';

// Which accounts of a tenant left, and which of them a session may remove. No Docker: the bridge and the
// accounts that its setups recorded are values.

const TENANT = {
	id: '5a8c0f3e-52d1-4a79-9a64-0c8f1e2b7d10',
	name: 'Fabrikam Partners',
	emailDomains: ['fabrikam.test']
};
const OTHER_TENANT = {
	id: '9e1f4b27-31a6-4c08-8d52-7b3a6c1f0e44',
	name: 'Tailwind',
	emailDomains: ['tailwind.test']
};

function makeBridge(entries: readonly { uid: string; address: string; tenants?: string[] }[]) {
	return {
		tenants: { home: null, partners: [TENANT, OTHER_TENANT] },
		allowlist: entries.map(({ uid, address, tenants }) => ({
			matrixUserId: `@${uid}:srv.example.com`,
			email: address,
			tenants: tenants ?? [TENANT.name]
		}))
	};
}

function makeAccount(
	uid: string,
	address: string,
	overrides: Partial<RecordedAccount> = {}
): RecordedAccount {
	return {
		tenantId: TENANT.id,
		accountId: `account-${uid}-${address}`,
		matrixUserId: `@${uid}:srv.example.com`,
		address: address.toLowerCase(),
		isCreated: true,
		isAssigned: true,
		...overrides
	};
}

describe('the accounts of a tenant that left', () => {
	it('are the recorded accounts whose address no entry that names the tenant carries, whoever the entry holds', () => {
		const bridge = makeBridge([
			{ uid: 'ada', address: 'ada@elsewhere.test' },
			// An entry of the tenant's other partner names the address too, which names no address for this one.
			{ uid: 'cal', address: 'cal@elsewhere.test', tenants: [OTHER_TENANT.name] },
			// An address that another Matrix account holds now.
			{ uid: 'heir', address: 'dee@elsewhere.test' }
		]);
		const accounts = [
			makeAccount('ada', 'ada@elsewhere.test'),
			makeAccount('cal', 'cal@elsewhere.test'),
			makeAccount('dee', 'dee@elsewhere.test'),
			makeAccount('bob', 'bob@elsewhere.test'),
			makeAccount('bob', 'bob@elsewhere.test', { tenantId: OTHER_TENANT.id, accountId: 'other' })
		];

		expect(listAccountsLeft(bridge, TENANT.id, accounts).map(({ address }) => address)).toEqual([
			'cal@elsewhere.test',
			'bob@elsewhere.test'
		]);
	});

	it('ignore the case of an address', () => {
		const bridge = makeBridge([{ uid: 'ada', address: 'Ada@Elsewhere.TEST' }]);

		expect(listAccountsLeft(bridge, TENANT.id, [makeAccount('ada', 'ada@elsewhere.test')])).toEqual(
			[]
		);
	});

	it('wait as a person left once, however many accounts of theirs hold the assignment, after the people added', () => {
		const bridge = makeBridge([{ uid: 'ada', address: 'ada.new@elsewhere.test' }]);
		const accounts = [
			makeAccount('bob', 'bob.one@elsewhere.test'),
			makeAccount('bob', 'bob.two@elsewhere.test'),
			makeAccount('ada', 'ada.old@elsewhere.test'),
			makeAccount('eve', 'eve@elsewhere.test', { isAssigned: false })
		];

		expect(listChangesWaiting(bridge, TENANT.id, accounts)).toEqual([
			{ kind: 'person added', matrixUserId: '@ada:srv.example.com' },
			{ kind: 'person left', matrixUserId: '@ada:srv.example.com' },
			{ kind: 'person left', matrixUserId: '@bob:srv.example.com' }
		]);
	});
});

describe('the departures that a session may remove', () => {
	it('are the accounts that left and hold the assignment, and none that a session removed already', () => {
		const bridge = makeBridge([{ uid: 'cal', address: 'cal@elsewhere.test' }]);
		const accounts = [
			makeAccount('cal', 'cal@elsewhere.test'),
			makeAccount('ada', 'ada@elsewhere.test'),
			makeAccount('bob', 'bob@elsewhere.test', { isAssigned: false })
		];

		expect(
			listDeparturesToRemove(bridge, TENANT.id, accounts).map(({ address }) => address)
		).toEqual(['ada@elsewhere.test']);
	});

	it('keep the earlier account of a person whose account at their new address is not assigned yet, and remove it once it is', () => {
		const bridge = makeBridge([{ uid: 'ada', address: 'ada.new@elsewhere.test' }]);
		const earlier = makeAccount('ada', 'ada.old@elsewhere.test');
		const added = makeAccount('ada', 'ada.new@elsewhere.test', { isAssigned: false });

		expect(listDeparturesToRemove(bridge, TENANT.id, [earlier])).toEqual([]);
		expect(listDeparturesToRemove(bridge, TENANT.id, [earlier, added])).toEqual([]);
		expect(
			listDeparturesToRemove(bridge, TENANT.id, [earlier, { ...added, isAssigned: true }])
		).toEqual([earlier]);
	});

	it('do not wait for a person whom no entry names any more, whose account then goes at once', () => {
		const bridge = makeBridge([{ uid: 'cal', address: 'cal@elsewhere.test' }]);

		expect(
			listDeparturesToRemove(bridge, TENANT.id, [makeAccount('ada', 'ada@elsewhere.test')])
		).toHaveLength(1);
	});
});

describe('the guest accounts that a tenant admin may have a session delete', () => {
	it('are the accounts that left and that a setup made, whatever their assignment, and no other', () => {
		const bridge = makeBridge([{ uid: 'cal', address: 'cal@elsewhere.test' }]);
		const accounts = [
			makeAccount('ada', 'ada@elsewhere.test'),
			// A session removed the assignment: the account stays in the tenant until the box deletes it.
			makeAccount('bob', 'bob@elsewhere.test', { isAssigned: false }),
			// The tenant had this one before the setup, or it is a member's: never offered.
			makeAccount('dee', 'dee@elsewhere.test', { isCreated: false }),
			makeAccount('cal', 'cal@elsewhere.test'),
			makeAccount('eva', 'eva@elsewhere.test', { tenantId: OTHER_TENANT.id, accountId: 'other' })
		];

		expect(listGuestsToOffer(bridge, TENANT.id, accounts).map(({ address }) => address)).toEqual([
			'ada@elsewhere.test',
			'bob@elsewhere.test'
		]);
	});

	it('leave out the earlier account of a person whose account at their new address is not assigned yet, and offer it once it is', () => {
		const bridge = makeBridge([{ uid: 'ada', address: 'ada@new.test' }]);
		const earlier = makeAccount('ada', 'ada@old.test');

		expect(listGuestsToOffer(bridge, TENANT.id, [earlier])).toEqual([]);
		expect(
			listGuestsToOffer(bridge, TENANT.id, [earlier, makeAccount('ada', 'ada@new.test')]).map(
				({ address }) => address
			)
		).toEqual(['ada@old.test']);
	});
});
