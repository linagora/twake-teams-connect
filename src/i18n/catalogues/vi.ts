import type { LinkKind } from '../../notices.js';
import type { Catalogue } from '../catalogue.js';
import { APP_NAME, SCRIPT_NAME } from '../names.js';

const SIGN_IN_URL_SENT = 'địa chỉ đăng nhập mà bot của cầu nối đã gửi cho bạn';
const RETRY = `Vui lòng mở lại ${SIGN_IN_URL_SENT}.`;

const ACCOUNT_KINDS: Readonly<Record<LinkKind, string>> = {
	guest: 'tài khoản khách',
	licensed: 'tài khoản có giấy phép'
};

// Vietnamese has no formal and informal pair of pronouns: the reader is addressed as bạn, with
// vui lòng for each request, which is the register of Microsoft's own Vietnamese. The pages of
// learn.microsoft.com in Vietnamese give no name of the Microsoft Entra admin center's pages (they
// are in English: docs/research/2026-12-21-entra-labels-in-seven-languages.md), so the steps name
// them in English alone, and keep the word tenant.
export const VIETNAMESE: Catalogue = {
	common: {
		backToTwakeChat: 'Quay lại Twake Chat',
		labelled: (label, value) => `${label}: ${value}`
	},
	connection: {
		connectTitle: 'Kết nối tenant Microsoft 365 của bạn',
		connectIntro: (organization, rolePhrase) =>
			`${organization} đề nghị bạn kết nối tenant Microsoft 365 của bạn với Twake Chat của tổ chức này, ${rolePhrase}.`,
		rolePhrase: { home: 'với vai trò tenant gốc', partner: 'với vai trò tenant đối tác' },
		roleExplanation: {
			home: 'Tenant gốc là tenant Microsoft 365 của chính tổ chức, nơi những người đã chuyển sang Twake Chat giữ một tài khoản Teams có giấy phép.',
			partner:
				'Tenant đối tác là tenant Microsoft 365 của các đối tác tiếp tục dùng Teams: người của tổ chức trò chuyện với họ từ Twake Chat, thông qua các tài khoản khách trong tenant của bạn.'
		},
		permissionsTitle: `Những việc ứng dụng ${APP_NAME} được phép làm trong tenant của bạn`,
		permissionsIntro:
			'Trên trang của Microsoft, bạn sẽ đồng ý cấp các quyền sau cho ứng dụng, tất cả đều là quyền được ủy quyền: ứng dụng chỉ hoạt động thay mặt cho tài khoản đã đăng nhập vào đó. Sau khi tenant của bạn được kết nối, trang này sẽ hướng dẫn bạn cách giới hạn ứng dụng cho những tài khoản mà bạn gán cho ứng dụng.',
		permissions: {
			'User.Read':
				'Đọc hồ sơ của tài khoản đăng nhập: mã định danh, loại, địa chỉ email và tổ chức của tài khoản.',
			offline_access:
				'Duy trì trạng thái đăng nhập, để liên kết của một tài khoản vẫn còn sau lần đăng nhập đầu tiên.',
			'Chat.Read':
				'Đọc tin nhắn và thành viên của các cuộc trò chuyện Teams của những tài khoản đã liên kết, và đăng ký nhận thông báo thay đổi của chúng.',
			'ChatMessage.Send':
				'Gửi vào Teams những tin nhắn mà các tài khoản đã liên kết viết trong Twake Chat.',
			'Chat.Create': 'Mở các cuộc trò chuyện Teams cho những tài khoản đã liên kết.',
			'ChatMember.ReadWrite':
				'Thêm và xóa thành viên của các cuộc trò chuyện nhóm của những tài khoản đã liên kết.'
		},
		nextTitle: 'Các bước tiếp theo',
		next: [
			'Bạn đăng nhập trên trang của Microsoft với tư cách quản trị viên tenant của bạn, và đồng ý cho toàn bộ tenant.',
			'Bạn đăng nhập thêm một lần nữa, bằng cùng một tài khoản, để chúng tôi đọc tên và các tên miền của tenant: lần đăng nhập đó chỉ yêu cầu đọc hồ sơ của bạn, và không có mã thông báo nào của lần đăng nhập đó được lưu giữ.',
			'Sau đó, trang này liệt kê những việc còn lại cần làm trong tenant của bạn.'
		],
		peopleByHand:
			'Những việc còn lại cần làm trong tenant của bạn liên quan đến tài khoản của những người mà tổ chức đã chọn cho tenant này, ở các địa chỉ email sau:',
		continueLabel: 'Tiếp tục đến Microsoft',
		validity: (expiresAt, formats) =>
			`URL kết nối này chỉ dùng được một lần và hết hạn vào ${formats.date(expiresAt)}.`,
		connectedTitle: 'Tenant đã được kết nối',
		connectedIntro: (tenant, organization, rolePhrase) =>
			`Tenant ${tenant} đã được kết nối với Twake Chat của ${organization}, ${rolePhrase}.`,
		progress: {
			starting: 'Cầu nối của tổ chức đang được khởi động, quá trình này mất vài phút.',
			restarting:
				'Cầu nối của tổ chức đang khởi động lại với tenant của bạn, quá trình này mất vài giây.',
			waiting: 'Cầu nối của tổ chức sẽ khởi động khi tenant gốc của nó được kết nối.'
		},
		leftTitle: 'Những việc còn lại cần làm trong tenant của bạn',
		leftIntro:
			'Cho đến khi bạn bật yêu cầu gán, Microsoft vẫn cho phép mọi tài khoản trong tenant của bạn đăng nhập vào ứng dụng: vui lòng thực hiện các bước này ngay, để chỉ những tài khoản có liên quan mới dùng được ứng dụng.',
		requireAssignmentStep: `Bật yêu cầu gán: trong Microsoft Entra admin center, mục Enterprise applications, mở ${APP_NAME}, sau đó chọn Properties, đặt tùy chọn “Assignment required?” thành Yes rồi lưu. Khi đó, người dùng và các ứng dụng khác phải được gán vào ứng dụng thì mới dùng được.`,
		assignStep:
			'Gán các tài khoản có liên quan, và chỉ những tài khoản đó: trong Users and groups, chọn Add user/group, chọn từng tài khoản, rồi chọn Assign.',
		inviteStep:
			'Mời các tài khoản khách: trong Users, chọn New user, rồi Invite external user, với địa chỉ email của từng người mà tổ chức đã cung cấp cho bạn. Mỗi người nhận được một lời mời qua email và chấp nhận lời mời đó.',
		assignGuestsStep:
			'Gán các tài khoản khách vào ứng dụng: trong Users and groups, chọn Add user/group, chọn từng tài khoản khách, rồi chọn Assign.',
		script: (appId) =>
			`Với tenant đối tác, tập lệnh ${SCRIPT_NAME} thực hiện tất cả những việc này chỉ bằng một lệnh, kể cả các tài khoản khách; tổ chức có thể cung cấp tập lệnh đó cho bạn. Tham số AppId của tập lệnh là ${appId}.`,
		optional: {
			title: 'Quyền tùy chọn',
			intro: `Cầu nối vẫn hoạt động khi không có chúng. Quyền mà bạn chọn sẽ được thêm vào các quyền mà ứng dụng ${APP_NAME} đang có cho mọi tài khoản trong tenant của bạn, và không quyền nào bị gỡ.`,
			grantNote:
				'Nếu bạn chọn một ô, trang đồng ý của Microsoft cũng liệt kê DelegatedPermissionGrant.ReadWrite.All: phiên cần quyền này để thêm một quyền vào ứng dụng.',
			unticked:
				'Ô để trống thì không thêm gì. Bạn có thể cấp quyền sau, bằng một URL cập nhật mà tổ chức sẽ gửi cho bạn.',
			given: (list) => `Đã cấp, theo bản ghi gần nhất của nền tảng: ${list}.`,
			consents: {
				files: {
					label: 'Tệp đính kèm trong Teams',
					name: 'tệp',
					text: 'Cho phép cầu nối đọc các tệp mà mọi người đính kèm vào tin nhắn Teams của họ và chuyển chúng sang Twake Chat. Nếu không có, Twake Chat chỉ hiển thị tên tệp. Quyền này bao gồm mọi tệp mà tài khoản đã liên kết có thể mở; cầu nối chỉ đọc những tệp mà tin nhắn đính kèm.'
				},
				photos: {
					label: 'Ảnh hồ sơ',
					name: 'ảnh',
					text: 'Cho phép cầu nối hiển thị ảnh hồ sơ của từng người trong Teams làm ảnh đại diện trong Twake Chat. Nếu không có, ảnh đại diện chỉ là một chữ cái. Một ảnh có thể mất một ngày mới xuất hiện. Bản thân quyền này cho truy cập hồ sơ cơ bản của mọi tài khoản trong tenant của bạn (tên, địa chỉ email và ảnh); cầu nối chỉ đọc ảnh.'
				},
				edits: {
					label: 'Chỉnh sửa và xóa được thực hiện trong Twake Chat',
					name: 'chỉnh sửa và xóa',
					text: 'Cho phép cầu nối chỉnh sửa hoặc xóa trong Teams một tin nhắn mà tác giả của nó chỉnh sửa hoặc xóa trong Twake Chat. Nếu không có, tin nhắn vẫn giữ nguyên trong Teams, và bot sẽ báo cho tác giả của nó. Quyền này bao gồm việc đọc và ghi trong mọi cuộc trò chuyện mà tài khoản đã liên kết có thể mở; cầu nối chỉ chỉnh sửa và xóa những tin nhắn của người thực hiện thay đổi.'
				}
			}
		},
		setup: {
			title: 'Nền tảng còn làm gì trong tenant của bạn',
			intro: `Sau khi bạn đồng ý, nền tảng cũng thiết lập tenant của bạn, ngay trong phiên của bạn: thêm ứng dụng ${APP_NAME} vào tenant của bạn, cấp cho ứng dụng sáu quyền dưới đây cho mọi tài khoản trong tenant của bạn, rồi xóa ứng dụng onboarding của nền tảng khỏi tenant của bạn và không giữ lại token nào.`,
			homeIntro: `Trong tenant gốc của tổ chức, nền tảng còn gán ứng dụng cho các tài khoản của những người trong danh sách cho phép của tổ chức, tìm theo địa chỉ email của họ, rồi bật yêu cầu gán, để chỉ những tài khoản này mới đăng nhập được vào ứng dụng.`,
			partnerIntro: `Trong tenant đối tác, nền tảng còn mời một tài khoản khách cho từng người trong danh sách cho phép của tổ chức mà mục của người đó nêu tenant của bạn, theo địa chỉ email trong mục ấy và dưới tên của người đó trong danh bạ của tổ chức, không kèm email mời của Microsoft. Sau đó nền tảng gán ứng dụng cho các tài khoản này và bật yêu cầu gán, để chỉ những tài khoản này đăng nhập được vào ứng dụng. Nền tảng không tạo nhóm (team) nào và không thêm tài khoản khách vào nhóm nào. Nếu tenant của bạn hạn chế ai được mời khách, tài khoản của bạn còn cần vai trò Guest Inviter hoặc User Administrator của Microsoft Entra, nếu không Microsoft sẽ từ chối các lời mời, và trang hiện ra sau khi thiết lập sẽ nói rõ.`,
			peopleIntro: {
				home: `Tổ chức đã chọn những người này cho tenant của bạn. Phiên tìm tài khoản của từng người theo địa chỉ email bên dưới rồi gán tài khoản đó cho ứng dụng ${APP_NAME}, để người đó đăng nhập được vào ứng dụng:`,
				partner: `Tổ chức đã chọn những người này cho tenant của bạn. Phiên tìm tài khoản khách của từng người theo địa chỉ email bên dưới, mời một tài khoản ở nơi tenant của bạn chưa có, rồi gán tài khoản đó cho ứng dụng ${APP_NAME}, để người đó đăng nhập được vào ứng dụng:`
			},
			roles:
				'Tài khoản của bạn cần vai trò Microsoft Entra là Quản trị viên ứng dụng đám mây (Cloud Application Administrator) hoặc Quản trị viên ứng dụng (Application Administrator). Không cần giấy phép Teams.',
			onboardingTitle: `Những việc ứng dụng onboarding ${APP_NAME} được phép làm trong tenant của bạn`,
			onboardingIntro:
				'Microsoft hiển thị các quyền này trên trang đồng ý của mình, và bạn chỉ chấp nhận chúng cho riêng tài khoản của bạn. Tất cả đều là quyền được ủy quyền: ứng dụng chỉ hành động nhân danh bạn, với các quyền mà vai trò của bạn cho phép.',
			onboardingPermissions: {
				'User.Read': 'Đọc hồ sơ của bạn, cùng tên và các miền của tổ chức bạn.',
				'User.ReadBasic.All': 'Tìm một tài khoản trong tenant của bạn theo địa chỉ email.',
				'Application.Read.All':
					'Đọc các ứng dụng trong tenant của bạn, để tìm ứng dụng của cầu nối và đọc các quyền đã cấp cho nó.',
				'Application.ReadWrite.All': `Thêm ứng dụng ${APP_NAME} vào tenant của bạn và xóa ứng dụng onboarding khỏi đó.`,
				'AppRoleAssignment.ReadWrite.All': `Gán tài khoản cho ứng dụng ${APP_NAME}.`,
				'DelegatedPermissionGrant.ReadWrite.All': `Cấp cho ứng dụng ${APP_NAME} các quyền của nó cho mọi tài khoản trong tenant của bạn.`,
				'User.Invite.All':
					'Mời vào tenant của bạn các tài khoản khách của những người trong danh sách cho phép, chỉ trong tenant đối tác.',
				'User.DeleteRestore.All':
					'Xóa các tài khoản khách mà quá trình thiết lập đã tạo cho những người đã rời đi, nếu bạn chọn ô tương ứng, chỉ trong tenant đối tác.'
			},
			grantTitle: `Những gì nền tảng cấp cho ứng dụng ${APP_NAME}`,
			grantIntro:
				'Microsoft không hiển thị khoản cấp quyền này, do chính nền tảng thực hiện sau khi bạn đồng ý với ứng dụng onboarding. Ứng dụng nhận sáu quyền này cho mọi tài khoản trong tenant của bạn:',
			next: [
				'Bạn đăng nhập trên trang của Microsoft, với tư cách quản trị viên tenant của bạn, và chấp nhận các quyền của ứng dụng onboarding chỉ cho tài khoản của bạn. Nếu Microsoft hiển thị ô dành cho toàn bộ tổ chức, hãy để trống: phiên hoạt động trong cả hai trường hợp.',
				'Nền tảng đọc tên và các miền của tenant của bạn, thêm ứng dụng vào đó, cấp quyền cho ứng dụng và xóa ứng dụng onboarding khỏi tenant của bạn. Nền tảng không giữ lại token nào.',
				'Sau đó trang này cho biết những gì đã làm và những gì còn lại cần làm trong tenant của bạn.'
			],
			byHand:
				'Nếu bạn từ chối ứng dụng onboarding, bạn vẫn có thể kết nối tenant của mình: bạn tự đồng ý với ứng dụng trên trang của Microsoft, như trước đây, và tự thiết lập tenant bằng tay.',
			byHandLabel: 'Kết nối không cần thiết lập',
			declinedMessage:
				'Microsoft chưa cấp sự đồng ý cho ứng dụng onboarding, nên nền tảng không thiết lập gì trong tenant của bạn. Vui lòng mở lại URL kết nối để bắt đầu lại: URL này vẫn dùng được.',
			missingRole:
				'Nếu trang của Microsoft yêu cầu quản trị viên phê duyệt, thì tài khoản bạn dùng để đăng nhập không có vai trò mà phiên cần.',
			declinedByHand: `Bạn cũng có thể kết nối tenant của mình mà không cần ứng dụng onboarding: hãy đồng ý với ứng dụng ${APP_NAME} trên trang của Microsoft, rồi tự thiết lập tenant bằng tay.`,
			declinedLabel: `Đồng ý với ứng dụng ${APP_NAME}`,
			done: `Ứng dụng ${APP_NAME} đã có trong tenant của bạn và đang có sáu quyền của nó cho mọi tài khoản trong tenant của bạn. Nền tảng đã xóa ứng dụng onboarding của mình khỏi tenant của bạn và không giữ lại token nào.`,
			incomplete: {
				application: `Nền tảng không thể thêm ứng dụng ${APP_NAME} vào tenant của bạn: Microsoft đã từ chối hoặc không trả lời. Hãy đồng ý với ứng dụng trên trang của Microsoft, như hướng dẫn nêu, rồi làm các bước dưới đây.`,
				grant: `Nền tảng đã thêm ứng dụng ${APP_NAME} vào tenant của bạn nhưng không thể cấp quyền cho ứng dụng: Microsoft đã từ chối hoặc không trả lời. Hãy đồng ý với ứng dụng trên trang của Microsoft, như hướng dẫn nêu, rồi làm các bước dưới đây.`,
				invitation: `Nền tảng chưa mời tài khoản khách cho mọi người có liên quan: Microsoft đã từ chối một lệnh gọi hoặc không phản hồi, hoặc những người mà trang này nêu có địa chỉ email thuộc một trong các miền riêng của tenant của bạn, hoặc do nhiều tài khoản dùng. Hãy tự mời các tài khoản khách có liên quan, như các bước bên dưới nêu.`,
				assignment: `Nền tảng chưa gán ứng dụng cho mọi tài khoản có liên quan: Microsoft đã từ chối hoặc không trả lời một lệnh gọi, hoặc những người được nêu trên trang này không có tài khoản nào ở địa chỉ của họ, hoặc có nhiều tài khoản. Hãy tự gán các tài khoản có liên quan, như các bước bên dưới nêu.`,
				deletion: `Nền tảng chưa xóa hết các tài khoản khách của những người đã rời đi: Microsoft đã từ chối hoặc không phản hồi. Hãy tự xóa chúng trong trung tâm quản trị Microsoft Entra, mục Users, hoặc mở URL cập nhật bên dưới khi tài khoản của bạn có vai trò User Administrator hoặc Privileged Authentication Administrator.`,
				requirement: `Nền tảng chưa bật yêu cầu gán cho ứng dụng, nên mọi tài khoản trong tenant của bạn vẫn có thể đăng nhập vào ứng dụng. Hãy tự bật yêu cầu này, như các bước bên dưới nêu, sau khi các tài khoản có liên quan đã được gán.`,
				cleanup: `Nền tảng không thể xóa ứng dụng onboarding của mình khỏi tenant của bạn. Hãy tự xóa ứng dụng doanh nghiệp tên ${APP_NAME} onboarding: trong trung tâm quản trị Microsoft Entra, mục Ứng dụng doanh nghiệp (Enterprise applications).`
			},
			progress: {
				title: `Đang thiết lập tenant của bạn`,
				unfinishedTitle: `Thiết lập chưa hoàn tất`,
				stoppedTitle: `Thiết lập đã dừng`,
				leftAgain: (steps) =>
					`Giống như phiên trước, và vì cùng một lý do, phiên này không thể hoàn tất ${steps.length > 1 ? 'các bước này' : 'bước này'}: ${steps.map((step) => `“${step}”`).join(', ')}.`,
				leftAgainRole: `Mỗi phiên mới cũng sẽ dừng ở đó, cho đến khi tài khoản bạn dùng để đăng nhập có một trong các vai trò được nêu bên dưới.`,
				running: `Nền tảng đang thiết lập tenant của bạn, ngay trong phiên của bạn. Trang này tự làm mới sau vài giây trong khi việc thiết lập diễn ra: hãy tự làm mới nếu trang không tự làm mới.`,
				stepsTitle: `Các bước của việc thiết lập`,
				steps: {
					application: `Thêm ứng dụng ${APP_NAME} vào tenant của bạn`,
					grant: `Cấp cho ứng dụng ${APP_NAME} sáu quyền của nó cho mọi tài khoản trong tenant của bạn`,
					invitation: `Mời một tài khoản khách cho từng người trong danh sách cho phép`,
					assignment: `Gán ứng dụng cho các tài khoản của những người trong danh sách cho phép`,
					deletion: `Xóa các tài khoản khách của những người đã rời đi`,
					requirement: `Bật yêu cầu gán để đăng nhập vào ứng dụng`,
					cleanup: `Xóa ứng dụng onboarding khỏi tenant của bạn`
				},
				states: {
					waiting: `Đang chờ`,
					running: `Đang thực hiện`,
					done: `Đã xong`,
					nobody: `Chưa có ai`,
					left: `Còn phải làm`
				},
				invited: (count) => `Số tài khoản khách đã mời: ${count}.`,
				assigned: (count, named) => `Số tài khoản đã gán: ${count} trên ${named}.`,
				unassigned: (count) => `Số lượt gán đã hủy cho những người đã rời đi: ${count}.`,
				kept: (count) =>
					`Tài khoản của những người đã rời đi và tạm thời vẫn được gán: ${count}. Hoặc danh sách cho phép của một tổ chức khác vẫn nêu họ, hoặc tài khoản của cùng người đó ở địa chỉ mới chưa sẵn sàng.`,
				deleted: (count) => `Số tài khoản khách đã xóa: ${count}.`,
				guestsKept: (count) =>
					`Số tài khoản khách được giữ lại: ${count}. Hoặc danh sách cho phép của một tổ chức khác vẫn nêu họ, hoặc người đó đã quay lại, hoặc việc gán của họ chưa được hủy.`,
				optionalHeld: (list) => `Quyền tùy chọn mà ứng dụng đang có trong tenant của bạn: ${list}.`,
				optionalMissing: (list) =>
					`Quyền tùy chọn mà ứng dụng chưa có, theo bản ghi gần nhất của nền tảng: ${list}. Cầu nối vẫn hoạt động khi không có chúng; bạn có thể cấp sau, bằng một URL cập nhật mà tổ chức sẽ gửi cho bạn.`,
				peopleTitle: `Những người mà nền tảng không gán được`,
				peopleIntro: `Nền tảng không tìm thấy tài khoản nào, hoặc tìm thấy nhiều tài khoản, ở địa chỉ email của những người này trong danh sách cho phép, và không gán gì cho họ. Hãy sửa địa chỉ trong danh sách cho phép hoặc sửa tài khoản, rồi tự gán tài khoản, như các bước bên dưới nêu.`,
				peopleReasons: {
					'no account': `không có tài khoản nào ở địa chỉ này`,
					'several accounts': `có nhiều tài khoản ở địa chỉ này`,
					'own domain': `không có tài khoản nào ở địa chỉ này, vốn thuộc một trong các miền riêng của tenant của bạn: nền tảng không tạo tài khoản khách cho địa chỉ này`,
					'invalid address': `Microsoft không chấp nhận địa chỉ này cho tài khoản khách (ví dụ có dấu cộng): nền tảng không tạo tài khoản khách cho địa chỉ này`
				},
				nextTitle: `Bước tiếp theo`,
				nobody: {
					home: `Hiện chưa có ai trong danh sách cho phép của tổ chức gắn với tenant của bạn: lúc này bạn không cần làm gì. Khi đã thêm người, tổ chức sẽ gửi cho bạn một URL cập nhật. Hãy mở URL đó và đăng nhập bằng cùng tài khoản này: phiên sẽ gán tài khoản của những người đó vào ứng dụng.`,
					partner: `Hiện chưa có ai trong danh sách cho phép của tổ chức gắn với tenant của bạn: lúc này bạn không cần làm gì. Khi đã thêm người, tổ chức sẽ gửi cho bạn một URL cập nhật. Hãy mở URL đó và đăng nhập bằng cùng tài khoản này: phiên sẽ mời một tài khoản khách cho từng người đó rồi gán tài khoản ấy vào ứng dụng.`
				},
				nobodyUntilThen: `Cho đến lúc đó, chỉ tài khoản đã được gán vào ứng dụng, hoặc một Global Administrator, mới đăng nhập được vào ứng dụng.`,
				nextByHandTitle: `Hoặc tự thêm bằng tay`,
				nextByHandIntro: `Nếu không có URL cập nhật, hãy làm các bước này cho từng người mà tổ chức thêm vào:`,
				refusals: {
					'guest invite settings': `Microsoft đã từ chối mời các tài khoản khách: Guest invite settings của tenant của bạn, hoặc các vai trò của tài khoản bạn đã đăng nhập, không cho phép. Trong Microsoft Entra admin center, mục Entra ID, External Identities, External collaboration settings, phần “Guest invite settings” quyết định ai được mời khách: phần này phải cho phép tài khoản của bạn, hoặc tài khoản của bạn phải có vai trò Guest Inviter hoặc User Administrator. Một thay đổi của thiết lập này có thể mất từ 15 đến 60 phút mới có hiệu lực.`,
					'cross-tenant access settings': `Microsoft đã từ chối mời một tài khoản khách vì Cross-tenant access settings của tenant của bạn: các cài đặt này phải cho phép cộng tác B2B với tổ chức của người được mời, và quản trị viên của tổ chức đó cũng phải cho phép. Trong Microsoft Entra admin center, mục Entra ID, External Identities, hãy kiểm tra Cross-tenant access settings.`,
					other: `Microsoft đã từ chối mời một tài khoản khách mà không nói lý do. Nguyên nhân thường là một cài đặt của tenant của bạn. Trong Microsoft Entra admin center, mục Entra ID, External Identities, hãy kiểm tra External collaboration settings (“Guest invite settings” quyết định ai được mời khách, còn “Collaboration restrictions” cho phép hoặc chặn lời mời tới các miền) và Cross-tenant access settings. Tài khoản của bạn cũng có thể cần vai trò Guest Inviter hoặc User Administrator.`
				},
				roleNames: {
					'Cloud Application Administrator':
						'Quản trị viên ứng dụng đám mây (Cloud Application Administrator)',
					'Application Administrator': 'Quản trị viên ứng dụng (Application Administrator)',
					'Privileged Role Administrator': 'Privileged Role Administrator',
					'User Administrator': 'User Administrator',
					'Privileged Authentication Administrator': 'Privileged Authentication Administrator',
					'Guest Inviter': 'Guest Inviter'
				},
				rolesTitle: `Các vai trò mà những bước này cần`,
				rolesIntro: `Microsoft từ chối các bước này, như khi tài khoản bạn dùng để đăng nhập thiếu một vai trò.`,
				rolesWhere: `Trong Microsoft Entra admin center, mục Users, hãy mở tài khoản đó, rồi Assigned roles. Một Privileged Role Administrator hoặc Global Administrator có thể thêm vào đó một trong các vai trò được nêu cho từng bước:`,
				finishTitle: `Để hoàn tất`,
				finishWait: `Hãy đợi vài phút để Microsoft áp dụng vai trò.`,
				finishOpen: `Mở URL cập nhật này và đăng nhập bằng cùng tài khoản đó:`,
				finishOnceMended: `Sau khi đã khắc phục điều đã chặn các bước, hãy mở URL cập nhật này:`,
				finishTerms: (expiresAt, formats) =>
					`URL này chỉ dùng được một lần và hết hạn vào ${formats.date(expiresAt)}, và phiên của URL chỉ thực hiện các bước còn lại. Hãy giữ kín URL này.`,
				finishWho: `Một quản trị viên của tenant của bạn có vai trò đó cùng với vai trò Quản trị viên ứng dụng đám mây (Cloud Application Administrator) hoặc Quản trị viên ứng dụng (Application Administrator), hoặc một Global Administrator, có thể mở URL này thay bạn: riêng vai trò đó không đủ để người giữ vai trò đó đồng ý cho ứng dụng onboarding.`,
				finishByHandTitle: `Hoặc tự hoàn tất bằng tay`,
				interrupted: `Nền tảng đã dừng trong khi thiết lập tenant của bạn. Các bước ở trên cho thấy những gì nó đã làm trước đó: hãy tự làm các bước còn lại, như các bước bên dưới nêu, và xóa ứng dụng onboarding nếu nó vẫn còn trong tenant của bạn.`,
				bridgeRemoved: `Tổ chức đã xóa cầu nối của mình trong khi nền tảng đang thiết lập tenant của bạn, nên nền tảng đã dừng lại. Các bước ở trên cho thấy những gì nền tảng đã làm trước đó: chúng vẫn còn trong tenant của bạn cho đến khi bạn gỡ bỏ, như hướng dẫn nêu.`,
				elsewhereTitle: `Trang không khả dụng`,
				elsewhereMessage: `Trang này dành cho trình duyệt đã bắt đầu việc thiết lập, và chỉ trong thời gian ngắn. Hãy mở trang trong trình duyệt đó; nếu hết thời gian, hãy hỏi người đã gửi URL kết nối cho bạn.`
			}
		},
		update: {
			title: 'Cập nhật tenant Microsoft 365 của bạn',
			intro: (organization, rolePhrase) =>
				`${organization} đề nghị bạn áp dụng các thay đổi đang chờ trong tenant Microsoft 365 của bạn, tenant này đã được kết nối với Twake Chat của tổ chức, ${rolePhrase}.`,
			changesTitle: 'Các thay đổi đang chờ trong tenant của bạn',
			changesIntro: {
				home: `Kể từ khi tenant của bạn được thiết lập, tổ chức đã thêm những người này vào danh sách cho phép của mình. Phiên tìm tài khoản của từng người theo địa chỉ email bên dưới rồi gán tài khoản đó cho ứng dụng ${APP_NAME}, để người đó đăng nhập được vào ứng dụng:`,
				partner: `Kể từ khi tenant của bạn được thiết lập, tổ chức đã thêm những người này vào danh sách cho phép của mình. Phiên tìm tài khoản khách của từng người theo địa chỉ email bên dưới, mời một tài khoản ở nơi tenant của bạn chưa có, rồi gán tài khoản đó cho ứng dụng ${APP_NAME}, để người đó đăng nhập được vào ứng dụng. Nếu tenant của bạn hạn chế ai được mời khách, tài khoản của bạn còn cần vai trò Guest Inviter hoặc User Administrator của Microsoft Entra:`
			},
			leftIntro: `Kể từ khi tenant của bạn được thiết lập, tổ chức đã gỡ những người này khỏi danh sách cho phép của mình, hoặc mục của họ không còn nêu tenant của bạn, hoặc địa chỉ của họ đã đổi. Phiên hủy việc gán cho ứng dụng ${APP_NAME} đối với tài khoản ở từng địa chỉ email bên dưới, để tài khoản đó không còn mở được cầu nối. Phiên giữ nguyên việc gán nếu tài khoản của cùng người đó ở địa chỉ mới chưa sẵn sàng:`,
			deleteTitle: 'Tài khoản khách của những người đã rời đi',
			deleteIntro:
				'Quá trình thiết lập đã tạo các tài khoản khách này trong tenant của bạn, cho những người mà danh sách cho phép của tổ chức không còn nêu cho tenant ở các địa chỉ này:',
			deleteLabel: 'Xóa luôn các tài khoản khách này trong phiên này',
			deleteNote:
				'Khi đó Teams hiển thị “Unknown User” (người dùng không xác định) thay cho tên của họ trong các cuộc trò chuyện trước đây, vĩnh viễn. Người đó cũng mất mọi quyền truy cập khác mà tenant của bạn đã cấp cho tài khoản này, ví dụ vào các nhóm và tệp. Microsoft giữ một tài khoản đã xóa trong 30 ngày, trong thời gian đó tenant của bạn có thể khôi phục nó. Xóa một tài khoản cần vai trò User Administrator hoặc Privileged Authentication Administrator của Microsoft Entra. Nếu bạn chọn ô này, phiên cũng xin Microsoft quyền User.DeleteRestore.All, mà trang đồng ý của Microsoft hiển thị.',
			deleteUnticked:
				'Nếu để trống, ô này không xóa gì: các tài khoản khách này vẫn ở trong tenant của bạn, và một URL cập nhật sẽ đề xuất lại chúng.',
			deleteOthers: 'Phiên không xóa tài khoản nào trong số các tài khoản khác ở trên.',
			deleteChanged:
				'Danh sách này đã thay đổi khi trang đang mở. Hãy đọc lại trước khi chọn ô này.',
			deleteGone: 'Không còn tài khoản khách nào để xóa: danh sách đã thay đổi khi trang đang mở.',
			ticksCleared: 'Hiện không còn ô nào được chọn: hãy chọn lại những ô bạn muốn.',
			noChanges:
				'Không có thay đổi nào đang chờ: phiên chỉ kiểm tra tenant của bạn có đúng như danh sách cho phép của tổ chức yêu cầu, rồi xóa ứng dụng onboarding của mình khỏi tenant của bạn.',
			againTitle: 'Vì sao Microsoft hỏi lại sự đồng ý của bạn',
			again:
				'Mỗi phiên xóa ứng dụng onboarding khỏi tenant của bạn khi kết thúc, để không còn gì của nó ở lại. Vì vậy Microsoft hiển thị lại trang đồng ý của mình, và bạn chỉ chấp nhận cho riêng tài khoản của bạn. Trang này chỉ yêu cầu những quyền mà các thay đổi ở trên cần.',
			apply:
				'Nền tảng áp dụng các thay đổi ở trên vào tenant của bạn, xóa ứng dụng onboarding khỏi tenant của bạn và không giữ lại token nào.',
			validity: (expiresAt, formats) =>
				`URL cập nhật này chỉ dùng được một lần và hết hạn vào ${formats.date(expiresAt)}.`,
			done: `Nền tảng đã áp dụng các thay đổi đang chờ trong tenant của bạn. Sau đó nền tảng đã xóa ứng dụng onboarding của mình khỏi tenant của bạn và không giữ lại token nào.`
		},
		failures: {
			unknown: {
				title: 'URL kết nối không xác định',
				message:
					'URL kết nối này không khớp với kết nối nào đang diễn ra. Vui lòng nhờ người đã gửi URL này cấp cho bạn một URL mới.'
			},
			used: {
				title: 'URL kết nối đã được sử dụng',
				message:
					'URL kết nối này đã được sử dụng: nó chỉ dùng được một lần. Nếu chính bạn đã dùng, tenant của bạn đã được kết nối; nếu không, vui lòng nhờ người đã gửi URL này cấp cho bạn một URL mới.'
			},
			expired: {
				title: 'URL kết nối đã hết hạn',
				message:
					'URL kết nối này đã hết hạn. Vui lòng nhờ người đã gửi URL này cấp cho bạn một URL mới.'
			},
			revoked: {
				title: 'URL kết nối đã bị thu hồi',
				message:
					'URL kết nối này đã bị thu hồi: nó không còn kết nối được tenant nào nữa. Vui lòng nhờ người đã gửi URL này cấp cho bạn một URL mới.'
			},
			'step expired': {
				title: 'Bước đã hết hạn',
				message:
					'Bước này của quá trình kết nối đã hết hạn hoặc đã được sử dụng. Vui lòng mở lại URL kết nối: trang sẽ cho biết tenant của bạn đã được kết nối chưa, hoặc cho phép bạn bắt đầu lại.'
			},
			'other browser': {
				title: 'Trình duyệt khác',
				message:
					'Phản hồi này của Microsoft đã đến một trình duyệt khác với trình duyệt đã bắt đầu kết nối: chưa có tenant nào được kết nối. Vui lòng mở lại URL kết nối, trong một trình duyệt duy nhất, và đi qua tất cả các trang từ đầu đến cuối.'
			},
			'bridge unavailable': {
				title: 'Kết nối hiện không khả dụng',
				message:
					'Cầu nối của tổ chức hiện chưa thể tiếp nhận tenant. Vui lòng mở lại URL kết nối sau vài phút, hoặc liên hệ với người đã gửi URL này cho bạn.'
			},
			'home tenant exists': {
				title: 'Tenant gốc đã được kết nối',
				message:
					'Tổ chức đã có tenant gốc: URL kết nối này không thể kết nối tenant của bạn nữa. Vui lòng liên hệ với người đã gửi URL này cho bạn.'
			},
			'consent refused': {
				title: 'Chưa có sự đồng ý',
				message:
					'Microsoft chưa cấp sự đồng ý: chưa có tenant nào được kết nối. Vui lòng mở lại URL kết nối và bắt đầu lại bằng tài khoản quản trị viên tenant của bạn.'
			},
			'sign-in refused': {
				title: 'Đăng nhập bị gián đoạn',
				message:
					'Việc đăng nhập vào tenant của bạn chưa hoàn tất: chưa có tenant nào được kết nối. Vui lòng mở lại URL kết nối để bắt đầu lại.'
			},
			'other tenant': {
				title: 'Không phải tenant đã đồng ý',
				message:
					'Tài khoản đã đăng nhập không thuộc tenant đã đồng ý: chưa có tenant nào được kết nối. Vui lòng mở lại URL kết nối và bắt đầu lại bằng cùng một tài khoản quản trị viên.'
			},
			'unusable organization': {
				title: 'Không đọc được tenant',
				message:
					'Microsoft không cung cấp tên hoặc tên miền nào mà cầu nối có thể coi là của tenant của bạn: chưa có tenant nào được kết nối. Vui lòng liên hệ với người đã gửi URL kết nối này cho bạn.'
			},
			'already connected': {
				title: 'Tenant đã được kết nối từ trước',
				message:
					'Tenant của bạn đã được kết nối với tổ chức: không có gì thay đổi. Vui lòng liên hệ với người đã gửi URL kết nối này cho bạn.'
			},
			'name taken': {
				title: 'Tên đã được sử dụng',
				message:
					'Một tenant khác của tổ chức đã mang tên tenant của bạn: chưa có tenant nào được kết nối. Vui lòng liên hệ với người đã gửi URL kết nối này cho bạn.'
			},
			'credentials rejected': {
				title: 'Tạm thời không thể kết nối',
				message:
					'Không thể thực hiện kết nối: sự cố nằm ở phía chúng tôi và chúng tôi đã được thông báo. Vui lòng mở lại URL kết nối sau vài giờ.'
			},
			'microsoft unavailable': {
				title: 'Microsoft không phản hồi',
				message:
					'Microsoft không phản hồi như mong đợi hoặc không kịp thời: chưa có tenant nào được kết nối. Vui lòng mở lại URL kết nối sau vài phút.'
			},
			'not connected': {
				title: 'Tenant chưa được kết nối',
				message:
					'Cầu nối không tiếp nhận được tenant của bạn: chưa có tenant nào được kết nối. Vui lòng mở lại URL kết nối sau vài phút, hoặc liên hệ với người đã gửi URL này cho bạn.'
			},
			'setup running': {
				title: 'Đang thiết lập',
				message:
					'Một lần thiết lập tenant của bạn đang chạy: chưa có gì thay đổi và URL cập nhật vẫn dùng được. Hãy đợi đến khi lần thiết lập đó kết thúc rồi mở lại URL cập nhật.'
			},
			'no tenant setup': {
				title: 'Không có gì để cập nhật',
				message:
					'Nền tảng không còn thiết lập tenant mà URL này dành cho: tenant đó đã bị ngắt kết nối, hoặc được kết nối lại thủ công. Chưa có gì thay đổi. Vui lòng liên hệ với người đã gửi URL này cho bạn.'
			}
		},
		updateFailures: {
			used: {
				title: 'URL cập nhật đã được sử dụng',
				message:
					'URL cập nhật này đã được sử dụng: nó chỉ dùng được một lần. Nếu tenant của bạn vẫn còn thay đổi đang chờ, vui lòng nhờ người đã gửi URL này cấp cho bạn một URL mới.'
			},
			expired: {
				title: 'URL cập nhật đã hết hạn',
				message:
					'URL cập nhật này đã hết hạn. Vui lòng nhờ người đã gửi URL này cấp cho bạn một URL mới.'
			},
			revoked: {
				title: 'URL cập nhật đã bị thu hồi',
				message:
					'URL cập nhật này đã bị thu hồi, nên nền tảng không thay đổi gì trong tenant của bạn. Vui lòng nhờ người đã gửi URL này cấp cho bạn một URL mới.'
			},
			'other browser': {
				title: 'Trình duyệt khác',
				message:
					'Phản hồi này của Microsoft đã đến một trình duyệt khác với trình duyệt đã bắt đầu cập nhật, nên nền tảng không thay đổi gì trong tenant của bạn. Vui lòng mở lại URL cập nhật, trong một trình duyệt duy nhất, và đi qua tất cả các trang từ đầu đến cuối.'
			},
			'bridge unavailable': {
				title: 'Cập nhật hiện không khả dụng',
				message:
					'Cầu nối của tổ chức hiện không khả dụng, nên nền tảng không thay đổi gì trong tenant của bạn. Vui lòng mở lại URL cập nhật sau vài phút, hoặc liên hệ với người đã gửi URL này cho bạn.'
			},
			'consent refused': {
				title: 'Chưa có sự đồng ý',
				message:
					'Microsoft chưa cấp sự đồng ý, nên nền tảng không thay đổi gì trong tenant của bạn. Vui lòng mở lại URL cập nhật để bắt đầu lại, bằng tài khoản quản trị viên tenant của bạn.'
			},
			'sign-in refused': {
				title: 'Đăng nhập bị gián đoạn',
				message:
					'Việc đăng nhập vào tenant của bạn chưa hoàn tất, nên nền tảng không thay đổi gì trong đó. Vui lòng mở lại URL cập nhật để bắt đầu lại.'
			},
			'other tenant': {
				title: 'Không phải tenant của URL này',
				message:
					'Tài khoản đã đăng nhập không thuộc tenant mà URL này dành cho, nên nền tảng không thay đổi gì. Vui lòng mở lại URL cập nhật và đăng nhập bằng tài khoản quản trị viên của tenant liên quan.'
			},
			'credentials rejected': {
				title: 'Tạm thời không thể cập nhật',
				message:
					'Không thể thực hiện cập nhật: sự cố nằm ở phía chúng tôi và chúng tôi đã được thông báo. Nền tảng không thay đổi gì trong tenant của bạn. Vui lòng mở lại URL cập nhật sau vài giờ.'
			},
			'microsoft unavailable': {
				title: 'Microsoft không phản hồi',
				message:
					'Microsoft không phản hồi như mong đợi hoặc không kịp thời, nên nền tảng không thay đổi gì trong tenant của bạn. Vui lòng mở lại URL cập nhật sau vài phút.'
			}
		}
	},
	signIn: {
		unknownUrl: {
			title: 'Địa chỉ đăng nhập không xác định',
			message:
				'Địa chỉ đăng nhập này không hợp lệ. Vui lòng gửi tin nhắn “link” cho bot của cầu nối để nhận các địa chỉ đăng nhập của bạn.'
		},
		failed: {
			title: 'Tạm thời không thể đăng nhập',
			message:
				'Cầu nối không xử lý được việc đăng nhập của bạn. Vui lòng mở lại địa chỉ đăng nhập sau vài phút.'
		},
		noDoublePuppet: {
			title: 'Chưa thể liên kết',
			message:
				'Cầu nối phải có khả năng đăng các tin nhắn bạn viết trong Teams vào Twake Chat bằng chính tài khoản của bạn, nhưng tài khoản của bạn chưa cho phép điều đó: quản trị viên của cầu nối phải hoàn tất việc thiết lập. Vui lòng mở lại địa chỉ đăng nhập này khi việc đó đã xong.'
		},
		linkedUrl: (tenant) => ({
			title: 'Tài khoản đã được liên kết từ trước',
			message: `Tài khoản Teams của bạn trong tenant ${tenant} đã được liên kết: địa chỉ này không còn mở phiên đăng nhập nữa.`
		}),
		otherAccount: (accountEmail) => ({
			title: 'Tài khoản bị từ chối',
			message: `Bạn đã đăng nhập bằng tài khoản ${accountEmail}, nhưng địa chỉ email trong mục của bạn thuộc danh sách cho phép của cầu nối là một địa chỉ khác: chưa có liên kết nào được tạo. Nếu tài khoản này là của bạn, vui lòng nhờ quản trị viên tổ chức của bạn thay địa chỉ email của mục đó bằng địa chỉ email của tài khoản này, rồi mở lại ${SIGN_IN_URL_SENT}: địa chỉ đó sẽ liên kết tài khoản này. Nếu không, vui lòng mở lại ${SIGN_IN_URL_SENT} và đăng nhập bằng địa chỉ email mà trang đề xuất.`
		}),
		linked: (tenant) => ({
			title: 'Đã liên kết tài khoản',
			message: `Tài khoản Teams của bạn trong tenant ${tenant} đã được liên kết. Bot của cầu nối xác nhận điều đó với bạn trong Twake Chat.`
		}),
		expired: {
			title: 'Phiên đăng nhập đã hết hạn',
			message: `Phiên đăng nhập này đã hết hạn hoặc đã được sử dụng. ${RETRY}`
		},
		notCompleted: (tenant) => ({
			title: 'Đăng nhập bị gián đoạn',
			message: `Việc đăng nhập vào ${tenant} chưa hoàn tất. ${RETRY}`
		}),
		notOnAllowlist: {
			title: 'Không thể liên kết',
			message:
				'Tài khoản của bạn không còn trong danh sách cho phép của cầu nối: vui lòng nhờ quản trị viên của cầu nối thêm bạn vào.'
		},
		notConfirmed: (tenant) => ({
			title: 'Đăng nhập chưa được xác nhận',
			message: `Microsoft chưa xác nhận việc đăng nhập vào ${tenant}. ${RETRY}`
		}),
		otherTenant: (tenant) => ({
			title: 'Tài khoản bị từ chối',
			message: `Bạn đã đăng nhập bằng tài khoản của một tenant khác với ${tenant}: chưa có liên kết nào được tạo. ${RETRY} Vui lòng đăng nhập bằng địa chỉ email mà trang đề xuất.`
		}),
		alreadyLinked: (tenant) => ({
			title: 'Tài khoản đã được liên kết từ trước',
			message: `Tài khoản Teams của bạn trong tenant ${tenant} đã được liên kết: không có gì thay đổi.`
		})
	},
	fileUrl: {
		noFile: {
			title: 'Không tìm thấy tệp',
			message:
				'Không có tệp nào tại địa chỉ này, địa chỉ có thể đã hết hạn. Vui lòng nhờ người đã gửi tệp cho bạn gửi lại.'
		},
		unavailable: {
			title: 'Tệp hiện không khả dụng',
			message: 'Tệp này tạm thời không khả dụng. Vui lòng thử lại sau vài phút.'
		},
		fileDetails: (size, expiresAt, formats) => {
			const until = `có sẵn đến ngày ${formats.day(expiresAt)}`;
			return size === null ? until : `${formats.size(size)}, ${until}`;
		}
	},
	poll: {
		label: 'Thăm dò ý kiến',
		howToAnswer: 'Để trả lời, vui lòng viết lựa chọn của bạn tại đây.'
	},
	platform: {
		unknownCallback: {
			title: 'Đăng nhập không xác định',
			message:
				'Lần đăng nhập này không khớp với cầu nối nào. Vui lòng mở lại địa chỉ đăng nhập mà bot của cầu nối đã gửi cho bạn.'
		},
		bridgeUnavailable: {
			title: 'Cầu nối hiện không khả dụng',
			message: 'Cầu nối hiện không phản hồi. Vui lòng mở lại địa chỉ này sau vài phút.'
		}
	},
	statements: {
		month: 'Tháng',
		previousMonth: 'Tháng trước',
		noPreviousMonth: 'không có (tháng đầu tiên)',
		organizationId: 'Mã định danh của tổ chức',
		domain: 'Tên miền',
		billedInternalUsers: 'Người dùng nội bộ được tính phí',
		previousBilledInternalUsers: 'Người dùng nội bộ được tính phí tháng trước',
		matrixAccount: 'Tài khoản Matrix',
		name: 'Tên',
		hasJoined: 'Mới tham gia từ tháng trước',
		joined: 'Mới tham gia từ tháng trước',
		left: 'Đã rời đi từ tháng trước',
		yes: 'có',
		no: 'không',
		notOver: 'Tháng này chưa kết thúc: các số liệu vẫn có thể thay đổi.',
		noDomains: 'Không thể đọc các tên miền: cột của chúng được để trống.',
		noNames: 'Không thể đọc các tên từ thư mục: cột của chúng được để trống.'
	},
	bot: {
		portalRoomTopic:
			'Được kết nối với một cuộc trò chuyện Microsoft Teams. Phòng này không được mã hóa đầu cuối: tin nhắn của bạn rời Twake Chat để đến Teams.',
		help: [
			'Các lệnh của cầu nối Teams:',
			'• link: gửi cho bạn các địa chỉ đăng nhập, cho từng tenant chưa có liên kết đang hoạt động',
			'• unlink [<tenant>]: xóa liên kết của bạn với tenant đó, hoặc tất cả liên kết của bạn',
			'• status: cho biết trạng thái các liên kết của bạn, theo từng tenant',
			'• chat <email> [<email> ...]: mở một cuộc trò chuyện Microsoft Teams với những người này',
			'• add <email>: thêm người này vào một trong các nhóm của bạn được kết nối với Microsoft Teams',
			'• reopen: mở lại các cuộc trò chuyện của tài khoản có giấy phép của bạn bằng các tài khoản khách của bạn',
			'• help: hiển thị trợ giúp này'
		],
		unknownCommand: 'Lệnh không xác định. Vui lòng gửi “help” để xem các lệnh.',
		unencryptedDirectChat:
			'Bot của cầu nối không thể đọc tin nhắn trong cuộc trò chuyện trực tiếp được mã hóa đầu cuối mà bạn đã mời nó vào: bot đọc các lệnh của bạn tại đây. Vui lòng gửi “help” để xem các lệnh.',
		linking: {
			notOnAllowlist:
				'Tài khoản của bạn không có trong danh sách cho phép của cầu nối: vui lòng nhờ quản trị viên cầu nối thêm bạn vào danh sách.',
			signInLine: (tenant, url) => `• ${tenant}: ${url}`,
			signInOffer: {
				one: 'Để liên kết tài khoản Teams của bạn, vui lòng mở địa chỉ đăng nhập của tenant và đăng nhập:',
				several:
					'Để liên kết các tài khoản Teams của bạn, vui lòng mở địa chỉ đăng nhập của từng tenant và đăng nhập:'
			},
			microsoftAsks:
				'Microsoft sẽ yêu cầu bạn đăng nhập bằng tài khoản Microsoft của tổ chức của bạn nếu bạn có, nếu không sẽ gửi một mã đến địa chỉ email của bạn, và địa chỉ này phải nhận được email. Nếu sau đó Microsoft hiển thị một trang trong đó tổ chức đối tác yêu cầu được đọc tên và địa chỉ email của bạn, vui lòng chấp nhận trang đó.',
			firstSignInUrls: {
				introduction:
					'Xin chào, tôi là bot của cầu nối Teams, kết nối Twake Chat với các tài khoản Teams của bạn. Bạn có tên trong danh sách cho phép của cầu nối: bạn có thể liên kết các tài khoản của mình. Khi một tài khoản đã được liên kết, cầu nối hành động trong Teams thay mặt bạn: đọc các cuộc trò chuyện Teams của bạn để hiển thị tại đây, gửi tin nhắn của bạn vào đó và mở cuộc trò chuyện mới khi bạn yêu cầu. Bạn có thể chấm dứt một liên kết bất cứ lúc nào bằng cách gửi cho tôi “unlink”.',
				validity: {
					one: 'Địa chỉ đăng nhập này còn hiệu lực cho đến khi tài khoản được liên kết. Vui lòng gửi “help” để xem các lệnh.',
					several:
						'Các địa chỉ đăng nhập này còn hiệu lực cho đến khi tài khoản của tenant được liên kết. Vui lòng gửi “help” để xem các lệnh.'
				},
				help: 'Vui lòng gửi “help” để xem các lệnh.'
			},
			addedSignInUrls: {
				one: 'Quyền truy cập của bạn vào cầu nối Teams đã thay đổi. Để liên kết tài khoản Teams của bạn thuộc tenant sau, vui lòng mở địa chỉ đăng nhập của tenant đó và đăng nhập:',
				several:
					'Quyền truy cập của bạn vào cầu nối Teams đã thay đổi. Để liên kết các tài khoản Teams của bạn thuộc các tenant sau, vui lòng mở địa chỉ đăng nhập của từng tenant và đăng nhập:'
			},
			readySignInUrls: {
				one: 'Quyền truy cập của bạn vào tenant sau đã sẵn sàng. Để liên kết tài khoản Teams của bạn, vui lòng mở địa chỉ đăng nhập của tenant đó và đăng nhập:',
				several:
					'Quyền truy cập của bạn vào các tenant sau đã sẵn sàng. Để liên kết các tài khoản Teams của bạn, vui lòng mở địa chỉ đăng nhập của từng tenant và đăng nhập:'
			},
			beingPrepared: {
				announced: (tenants, formats) =>
					tenants.length > 1
						? `Quyền truy cập của bạn vào các tenant ${formats.list(tenants)} đang được chuẩn bị: ngay khi quyền truy cập vào một tenant sẵn sàng, tôi sẽ nhắn lại cho bạn kèm địa chỉ đăng nhập của tenant đó.`
						: `Quyền truy cập của bạn vào tenant ${formats.list(tenants)} đang được chuẩn bị: ngay khi sẵn sàng, tôi sẽ nhắn lại cho bạn kèm địa chỉ đăng nhập.`,
				unavailable: (tenants, formats) =>
					tenants.length > 1
						? `Quyền truy cập của bạn vào các tenant ${formats.list(tenants)} đang được chuẩn bị: địa chỉ đăng nhập của các tenant này chưa có.`
						: `Quyền truy cập của bạn vào tenant ${formats.list(tenants)} đang được chuẩn bị: địa chỉ đăng nhập của tenant này chưa có.`
			},
			allLinked:
				'Mỗi tenant của bạn đã có một liên kết đang hoạt động: vui lòng gửi “status” để xem các liên kết đó.',
			linkStatus: {
				title: 'Trạng thái các liên kết của bạn:',
				none: (tenant) => `• ${tenant}: chưa có`,
				preparing: (tenant) => `• ${tenant}: chưa có, quyền truy cập của bạn đang được chuẩn bị`,
				broken: (tenant, linkKind) =>
					`• ${tenant}: bị gián đoạn (${ACCOUNT_KINDS[linkKind]}), vui lòng gửi “link” để khôi phục`,
				active: (tenant, linkKind, { receivesEvents, otherAddress }) =>
					[
						`• ${tenant}: đang hoạt động (${ACCOUNT_KINDS[linkKind]})`,
						...(otherAddress === null
							? []
							: [
									`thông qua ${otherAddress}, không phải địa chỉ email trong mục của bạn thuộc danh sách cho phép`
								]),
						...(receivesEvents ? [] : ['không nhận tin nhắn Teams'])
					].join(', ')
			},
			unlinked: (tenants) =>
				tenants.length > 1
					? `Đã xóa liên kết: ${tenants.join(', ')}. Bạn rời khỏi các phòng của các tenant này.`
					: `Đã xóa liên kết: ${tenants.join(', ')}. Bạn rời khỏi các phòng của tenant này.`,
			linkHasOtherAddress: (tenant, accountEmail, entryEmail) =>
				`Liên kết của bạn với tenant ${tenant} đang dùng tài khoản ${accountEmail}, trong khi mục của bạn thuộc danh sách cho phép của cầu nối hiện có địa chỉ email ${entryEmail}. Các trao đổi của bạn vẫn tiếp tục qua tài khoản đó: nếu đó đúng là tài khoản của bạn trong tenant này, bạn không cần làm gì. Để chuyển sang tài khoản ${entryEmail}, vui lòng gửi “unlink ${tenant}”, rồi gửi “link”: bạn sẽ rời khỏi các phòng của tenant này và mở lại các cuộc trò chuyện bằng “chat”.`,
			linksEndedByAllowlist: ({ named, removed, several }, formats) => {
				const removedLabel = `${formats.count(removed)} tenant đã bị gỡ khỏi cầu nối`;
				const list = formats.list(removed === 0 ? named : [...named, removedLabel]);
				return [
					`Danh sách cho phép của cầu nối không còn cho phép ${several ? 'các liên kết' : 'liên kết'} của bạn với ${list}:`,
					`${several ? 'các liên kết này đã chấm dứt' : 'liên kết này đã chấm dứt'}, và cầu nối không còn hành động trong Teams thay mặt bạn ${several ? 'trong các tenant này' : 'trong tenant này'}.`,
					`Bạn rời khỏi các phòng của ${several ? 'các tenant này' : 'tenant này'}.`,
					'Nếu đây là nhầm lẫn, vui lòng liên hệ quản trị viên cầu nối.'
				].join(' ');
			},
			bridgeRemoved:
				'Cầu nối giữa Twake Chat và Microsoft Teams đã bị xóa: không còn có thể liên kết với Teams, và cầu nối không còn hành động trong Teams thay mặt bạn. Các phòng của bạn được kết nối với các cuộc trò chuyện Teams vẫn ở lại đây cùng lịch sử, nhưng những gì được viết trong đó sẽ không còn đến Teams. Tôi rời cuộc trò chuyện này: tôi sẽ không trả lời các lệnh của bạn nữa.',
			noLink: {
				any: 'Bạn chưa có liên kết nào.',
				tenant: (tenant) => `Bạn chưa có liên kết với tenant ${tenant}.`
			},
			unknownTenant: (tenants) =>
				`Không có tenant nào của bạn mang tên này. Các tenant của bạn: ${tenants.join(', ')}.`,
			linked: (tenant, linkKind, email) =>
				`Đã thiết lập liên kết với tenant ${tenant}: cầu nối hành động trong Teams thông qua ${ACCOUNT_KINDS[linkKind]} của bạn ${email}.`,
			cannotReceiveEvents: (tenant) =>
				`Tenant ${tenant}: tài khoản Teams này không thể nhận tin nhắn Teams; các tin nhắn đó sẽ không đến Twake Chat.`,
			linkBroken: {
				SIGN_IN_REQUIRED: (tenant) =>
					`Liên kết của bạn với tenant ${tenant} bị gián đoạn: Microsoft không còn cho phép cầu nối hành động thông qua tài khoản Teams của bạn. Để khôi phục, vui lòng mở địa chỉ đăng nhập này và đăng nhập; các tin nhắn Teams nhận được trong thời gian đó sẽ đến sau:`,
				QUOTA_REACHED: (tenant) =>
					`Liên kết của bạn với tenant ${tenant} bị gián đoạn: Teams từ chối gửi cho cầu nối các tin nhắn trong các cuộc trò chuyện Teams của bạn, như khi đạt hạn mức của Microsoft, đối với tài khoản của bạn hoặc đối với tenant ${tenant}. Vui lòng báo cho quản trị viên của tenant ${tenant}; khi hạn mức được giải phóng, vui lòng mở địa chỉ đăng nhập này và đăng nhập, và các tin nhắn Teams nhận được trong thời gian đó sẽ đến sau:`,
				ACCOUNT_REFUSED: (tenant) =>
					`Liên kết của bạn với tenant ${tenant} bị gián đoạn: Teams từ chối cho cầu nối truy cập mọi cuộc trò chuyện của tài khoản của bạn, như đối với một tài khoản không có giấy phép Teams. Nếu tổ chức của bạn đã thu hồi giấy phép đó, vui lòng gửi “reopen”: các cuộc trò chuyện của bạn với các đối tác sẽ tiếp tục thông qua các tài khoản khách của bạn tại tenant của họ. Nếu không, vui lòng báo cho quản trị viên của tenant ${tenant}; khi quyền truy cập được khôi phục, vui lòng mở địa chỉ đăng nhập này và đăng nhập, và các tin nhắn Teams nhận được trong thời gian đó sẽ đến sau:`
			}
		},
		chats: {
			usage:
				'Vui lòng nhập địa chỉ email của một người hoặc của nhiều người: “chat <email> [<email> ...]”.',
			groupOpened: (emails) =>
				`Cuộc trò chuyện nhóm Teams với ${emails} đã sẵn sàng: vui lòng nhắn cho những người này trong phòng mang tên của họ.`,
			groupUnsupported: (emails) =>
				`Cầu nối không thể mở cuộc trò chuyện nhóm Teams với ${emails} từ Twake Chat: Teams không tìm thấy một trong những người này, hoặc không cho phép tài khoản của bạn làm việc đó. Vui lòng tạo cuộc trò chuyện từ Teams, khi đó nó sẽ xuất hiện tại đây cùng tin nhắn đầu tiên.`,
			groupUnknown: (emails) =>
				`Teams chưa xác nhận việc tạo cuộc trò chuyện nhóm với ${emails}: vui lòng kiểm tra trong Teams xem cuộc trò chuyện đó có tồn tại không. Cầu nối không tạo lại lần thứ hai để tránh trùng lặp.`,
			groupNoLink:
				'Không liên kết nào của bạn tiếp cận được tất cả những người này: cầu nối chỉ tạo cuộc trò chuyện nhóm Teams thông qua một liên kết, với những người mà liên kết đó tiếp cận được. Chưa có cuộc trò chuyện nào được tạo. Vui lòng tạo cuộc trò chuyện từ Teams, khi đó nó sẽ xuất hiện tại đây cùng tin nhắn đầu tiên.',
			groupAllLinked: (emails) =>
				`Tất cả những người này đều dùng Twake Chat: ${emails}. Mọi người có thể nhắn cho nhau tại đó, nên cầu nối không tạo cuộc trò chuyện nhóm Teams nào.`,
			groupOpenedNoRoom: (emails) =>
				`Teams đã mở cuộc trò chuyện nhóm với ${emails}, nhưng không có phòng nào được kết nối với cuộc trò chuyện đó: tất cả những người này đều dùng Twake Chat, nơi mọi người có thể nhắn cho nhau.`,
			opened: (email) =>
				`Cuộc trò chuyện Teams với ${email} đã sẵn sàng: vui lòng nhắn cho người này trong phòng mang tên của họ.`,
			unsupported: (email) =>
				`Cầu nối không thể mở cuộc trò chuyện Teams với ${email} từ Twake Chat: vui lòng nhờ người này nhắn cho bạn từ Teams, khi đó cuộc trò chuyện sẽ xuất hiện tại đây.`,
			failed: (email) =>
				`Cầu nối không thể mở cuộc trò chuyện Teams với ${email}: vui lòng thử lại sau.`,
			linkBroken: (email, tenant) =>
				`Cầu nối không thể mở cuộc trò chuyện Teams với ${email}: liên kết của bạn với tenant ${tenant} bị gián đoạn. Để khôi phục, vui lòng mở địa chỉ đăng nhập đã gửi ở trên, hoặc gửi “link” để nhận một địa chỉ; sau đó vui lòng yêu cầu lại cuộc trò chuyện này.`,
			beingPrepared: (email, tenant) =>
				`Cầu nối chưa thể mở cuộc trò chuyện Teams với ${email}: quyền truy cập của bạn vào tenant ${tenant}, nơi có địa chỉ này, đang được chuẩn bị.`,
			encrypted: (email) =>
				`Phòng của cuộc trò chuyện Teams của bạn với ${email} được mã hóa đầu cuối: cầu nối không còn chuyển tiếp phòng này nữa.`,
			guestAccountRoom: (tenant, url) =>
				[
					`Một cuộc trò chuyện Teams khác với người này diễn ra thông qua tài khoản khách của bạn tại tenant ${tenant}, trong phòng sau đây: ${url}`,
					'Phòng hiện tại vẫn được kết nối với cuộc trò chuyện trước đó, cuộc trò chuyện của tài khoản có giấy phép của bạn.'
				].join('\n'),
			ghostInviteDeclined:
				'Không thể mời một người dùng Microsoft Teams: để nhắn cho họ, vui lòng gửi “chat <email>” tại đây.'
		},
		adds: {
			usage: 'Vui lòng nhập địa chỉ email của một người: “add <email>”.',
			noGroup:
				'Bạn không ở trong nhóm nào được kết nối với một cuộc trò chuyện Microsoft Teams, nên không có nhóm nào để thêm người này vào. Để tạo một nhóm, vui lòng gửi “chat <email> <email> ...” kèm nhiều địa chỉ.',
			whichGroup: (email, minutes, formats) =>
				`Nên thêm ${email} vào nhóm nào? Vui lòng trả lời bằng số thứ tự của nhóm trong vòng ${formats.count(minutes)} ${formats.plural(minutes, { other: 'phút' })}:`,
			unnamedGroup: 'một nhóm không có tên',
			openedOn: (day) => `mở ngày ${day}`,
			wrongNumber: (count, formats) =>
				`Không có nhóm nào mang số này: vui lòng trả lời bằng một số từ 1 đến ${formats.count(count)}, hoặc gửi một lệnh khác.`,
			groupGone:
				'Nhóm này không còn được kết nối với cuộc trò chuyện Microsoft Teams nữa. Vui lòng trả lời bằng số của một nhóm khác, hoặc gửi lại “add <email>”.',
			added: (email, group) =>
				`${email} hiện đã ở trong nhóm${group === null ? '' : ` “${group}”`}: người này thấy các tin nhắn được gửi từ bây giờ, không thấy các tin nhắn trước đó.`,
			already: (email, group) =>
				`${email} đã ở trong nhóm${group === null ? '' : ` “${group}”`} rồi: không cần thêm nữa.`,
			unreachable: (email) =>
				`Cầu nối không thể thêm ${email}: tài khoản Teams sẽ thêm người này không tìm thấy ai với địa chỉ này. Vui lòng thêm người này trực tiếp trong Teams.`,
			unsupported: (email) =>
				`Teams không thêm ${email} vào nhóm, hoặc không cho phép tài khoản của bạn làm việc đó. Vui lòng thêm người này trực tiếp trong Teams.`,
			failed: (email) => `Cầu nối không thể thêm ${email} vào nhóm: vui lòng thử lại sau.`,
			linkBroken: (email) =>
				`Cầu nối không thể thêm ${email} vào nhóm: liên kết của bạn bị gián đoạn. Để khôi phục, vui lòng mở địa chỉ đăng nhập đã gửi ở trên, hoặc gửi “link” để nhận một địa chỉ; sau đó vui lòng yêu cầu lại việc thêm này.`
		},
		reopenings: {
			usage: (maxLength, formats) =>
				`Vui lòng gửi “reopen” để xem các cuộc trò chuyện mà các tài khoản khách của bạn có thể tiếp tục. Sau đó trả lời bằng “reopen yes”, bằng “reopen” kèm các số, hoặc, để đổi một tin nhắn, bằng “reopen new <nội dung>” hay “reopen old <nội dung>”, tối đa ${formats.count(maxLength)} ký tự.`,
			nothing: 'Bạn không có cuộc trò chuyện nào cần mở lại bằng tài khoản khách.',
			offer: {
				chats: (count, formats) =>
					count === 1
						? 'Cầu nối có thể mở lại cuộc trò chuyện này bằng tài khoản khách của bạn:'
						: `Cầu nối có thể mở lại ${formats.count(count)} cuộc trò chuyện này bằng các tài khoản khách của bạn:`,
				later: (count, formats) =>
					`Còn ${formats.count(count)} cuộc trò chuyện khác: vui lòng gửi lại “reopen” khi các cuộc trò chuyện này đã được mở.`,
				newMessage: (message) =>
					`Trong cuộc trò chuyện mới, cầu nối sẽ viết thay bạn: “${message}”`,
				oldMessage: (message) => `Sau đó, trong cuộc trò chuyện cũ: “${message}”`,
				noOldMessage:
					'Cầu nối sẽ không viết gì trong cuộc trò chuyện cũ: liên kết của tài khoản có giấy phép của bạn bị gián đoạn.',
				nothingSent: (minutes, formats) =>
					`Chưa có gì được gửi đi. Vui lòng trả lời trong vòng ${formats.count(minutes)} ${formats.plural(minutes, { other: 'phút' })}:`,
				yes: {
					one: '• reopen yes: mở lại cuộc trò chuyện này',
					several: '• reopen yes: mở lại tất cả các cuộc trò chuyện này'
				},
				some: '• reopen 1 2: chỉ mở lại các cuộc trò chuyện mang những số này',
				newWords: '• reopen new <nội dung>: thay tin nhắn trong cuộc trò chuyện mới',
				oldWords: '• reopen old <nội dung>: thay tin nhắn trong cuộc trò chuyện cũ',
				groups:
					'Các cuộc trò chuyện nhóm không được mở lại: vui lòng nhờ một đối tác thêm tài khoản khách của bạn vào đó.'
			},
			lost: (chats, formats) =>
				`Không có tài khoản khách nào của bạn có thể tiếp tục: ${formats.list(chats)}.`,
			wrongNumber: (count, formats) =>
				`Một trong các số này không có trong danh sách: vui lòng trả lời bằng các số từ 1 đến ${formats.count(count)}, hoặc bằng “reopen yes”.`,
			started: (count, formats) =>
				count === 1
					? 'Cầu nối đang mở lại cuộc trò chuyện này: tôi sẽ trả lời bạn khi hoàn tất.'
					: `Cầu nối đang mở lại ${formats.count(count)} cuộc trò chuyện: tôi sẽ trả lời bạn khi hoàn tất.`,
			running: (left, formats) =>
				`Cầu nối đang mở lại các cuộc trò chuyện của bạn, còn ${formats.count(left)}: tôi sẽ trả lời bạn khi hoàn tất.`,
			done: {
				reopened: (count, formats) =>
					count === 1
						? 'Một cuộc trò chuyện tiếp tục bằng tài khoản khách của bạn, trong phòng mới của nó.'
						: `${formats.count(count)} cuộc trò chuyện tiếp tục bằng các tài khoản khách của bạn, mỗi cuộc trong phòng mới của nó.`,
				none: 'Không có cuộc trò chuyện nào được mở lại.',
				notTold: (chats, formats) =>
					`Đã mở lại, nhưng tin nhắn đầu tiên của bạn chưa đến được Teams, hoặc Teams chưa xác nhận: ${formats.list(chats)}. Vui lòng viết trong phòng mới của họ: những người này chưa được báo rằng cuộc trò chuyện tiếp tục ở đó.`,
				notOpened: (chats, formats) =>
					`Chưa được mở lại: ${formats.list(chats)}. Vui lòng gửi lại “reopen” để thử lại.`
			},
			unnamedChat: 'một cuộc trò chuyện không có tên',
			others: (count, formats) => `${formats.count(count)} cuộc trò chuyện khác`,
			messages: {
				inNewChat:
					'Xin chào, từ nay tôi viết cho bạn từ cuộc trò chuyện này: vui lòng trả lời tôi tại đây.',
				inOldChat:
					'Xin chào, tôi sắp ngừng đọc cuộc trò chuyện này. Tôi vừa viết cho bạn trong một cuộc trò chuyện mới: vui lòng trả lời tôi ở đó.'
			}
		},
		messages: {
			failed: 'Không thể gửi tin nhắn này đến Teams.',
			unsupported:
				'Tin nhắn này không được gửi: tài khoản Teams của bạn không cho phép cầu nối gửi tin nhắn.',
			unknown:
				'Teams chưa xác nhận tin nhắn này: vui lòng kiểm tra trong Teams xem tin nhắn đã đến chưa. Cầu nối không gửi lại tin nhắn, để tránh gửi trùng.',
			linkBroken:
				'Tin nhắn này chưa được gửi đến Teams: liên kết của bạn bị gián đoạn. Để khôi phục, vui lòng mở địa chỉ đăng nhập mà bot của cầu nối đã gửi cho bạn, hoặc gửi cho bot “link”; sau đó vui lòng gửi lại tin nhắn này.',
			linkBrokenBesideGuest: (url) =>
				[
					`Tin nhắn này chưa được gửi đến Teams: liên kết của tài khoản có giấy phép của bạn bị gián đoạn. Vui lòng viết cho người này trong phòng sử dụng tài khoản khách của bạn: ${url}`,
					'Để khôi phục liên kết, vui lòng mở địa chỉ đăng nhập mà bot của cầu nối đã gửi cho bạn, hoặc gửi cho bot “link”.'
				].join('\n'),
			imageTooLarge: (maxMegabytes) =>
				`Ảnh này không được gửi đến Teams: ảnh vượt quá ${maxMegabytes} MB, kích thước tối đa mà cầu nối có thể gửi đến đó.`,
			fileNotSent: 'Tệp này không được gửi đến Teams: cầu nối không gửi tệp đến đó.',
			reactionNotSent: 'Không thể chuyển phản ứng của bạn với tin nhắn này đến Teams.',
			reactionNotTakenBack:
				'Không thể gỡ phản ứng của bạn với tin nhắn này trong Teams: vui lòng gỡ phản ứng đó trực tiếp trong Teams.',
			imagesNotShown: (count, formats) =>
				count === 1
					? 'Một ảnh được gửi trong Teams không thể chuyển sang đây: vui lòng mở Teams để xem ảnh.'
					: `${formats.count(count)} ảnh được gửi trong Teams không thể chuyển sang đây: vui lòng mở Teams để xem các ảnh.`,
			filesNotShown: (names, formats) =>
				names.length === 1
					? `Tệp ${formats.list(names.map((name) => `“${name}”`))} được gửi trong Teams không thể chuyển sang đây: vui lòng mở Teams để xem tệp.`
					: `Các tệp ${formats.list(names.map((name) => `“${name}”`))} được gửi trong Teams không thể chuyển sang đây: vui lòng mở Teams để xem các tệp.`,
			attachmentsNotShown:
				'Một thành phần trong tin nhắn được gửi trong Teams, chẳng hạn một thẻ, không thể hiển thị tại đây: vui lòng mở Teams để xem.',
			textCut:
				'Một tin nhắn được gửi trong Teams quá dài để hiển thị đầy đủ tại đây: vui lòng mở Teams để đọc phần cuối.',
			editNotSent:
				'Chỉnh sửa của bạn không được chuyển đến Teams: những người trò chuyện với bạn trong Teams vẫn thấy tin nhắn này như khi bạn gửi.',
			deletionNotSent:
				'Tin nhắn này không bị xóa trong Teams: những người trò chuyện với bạn trong Teams vẫn thấy tin nhắn.',
			changeTooOld:
				'Tin nhắn này đã quá cũ nên cầu nối không thể chỉnh sửa hay xóa nó trong Teams: nếu tin nhắn đã đến Teams, những người trò chuyện với bạn trong Teams vẫn thấy tin nhắn như cũ.',
			notSent:
				'Tin nhắn này không được gửi đến Teams: cầu nối không chuyển loại tin nhắn này đến đó.',
			roomForgotten:
				'Tin nhắn này không được gửi đến Teams: phòng này không còn được kết nối với cuộc trò chuyện Teams của nó. Vui lòng viết trong phòng mới nhất của cuộc trò chuyện này; nếu chưa có, phòng đó sẽ mở khi có tin nhắn tiếp theo từ Teams.',
			editNotShown:
				'Tin nhắn này đã được chỉnh sửa trong Teams, nhưng bản chỉnh sửa không thể hiển thị tại đây: vui lòng mở Teams để xem.',
			inviteRevokedGroup:
				'Lời mời đã bị thu hồi: chỉ có thể mời vào phòng này những người dùng Microsoft Teams hoặc những người đã được liên kết với Teams như bạn, vì mọi thành viên trong phòng đều tham gia cuộc trò chuyện Teams được kết nối với phòng. Để thêm một người dùng Teams theo địa chỉ email, vui lòng gửi “add <email>” trong cuộc trò chuyện trực tiếp của bạn với bot của cầu nối.',
			memberAdditionUnsupported:
				'Lời mời đã bị thu hồi: Teams không thêm người này vào cuộc trò chuyện, hoặc không cho phép tài khoản của bạn làm việc đó. Vui lòng thêm họ trực tiếp trong Teams.',
			memberAdditionFailed:
				'Lời mời đã bị thu hồi: cầu nối không thể thêm người này vào cuộc trò chuyện Teams. Vui lòng thử lại sau; nếu liên kết của bạn bị gián đoạn, hãy khôi phục nó trước: mở địa chỉ đăng nhập mà bot của cầu nối đã gửi cho bạn, hoặc gửi cho bot “link”.',
			memberRemovalUnsupported:
				'Teams không gỡ người này khỏi cuộc trò chuyện, hoặc không cho phép tài khoản của bạn làm việc đó: họ sẽ quay lại phòng này. Vui lòng gỡ họ trực tiếp trong Teams.',
			memberRemovalFailed:
				'Cầu nối không thể gỡ người này khỏi cuộc trò chuyện Teams: họ sẽ quay lại phòng này. Vui lòng thử lại sau; nếu liên kết của bạn bị gián đoạn, hãy khôi phục nó trước: mở địa chỉ đăng nhập mà bot của cầu nối đã gửi cho bạn, hoặc gửi cho bot “link”.'
		},
		rooms: {
			openingNotice:
				'Phòng này được kết nối với một cuộc trò chuyện Microsoft Teams. Những nội dung sau không được chuyển qua lại giữa hai bên: định dạng văn bản, các tin nhắn cũ của cuộc trò chuyện Teams, các chỉnh sửa và việc xóa được thực hiện tại đây, phiếu bầu của các cuộc thăm dò ý kiến, nhãn dán và vị trí, cũng như thẻ và các thành phần khác riêng của Teams.',
			openingNoticeEditsCross:
				'Phòng này được kết nối với một cuộc trò chuyện Microsoft Teams. Những nội dung sau không được chuyển qua lại giữa hai bên: định dạng văn bản, các tin nhắn cũ của cuộc trò chuyện Teams, phiếu bầu của các cuộc thăm dò ý kiến, nhãn dán và vị trí, cũng như thẻ và các thành phần khác riêng của Teams.',
			inviteRevoked:
				'Lời mời đã bị thu hồi: chỉ cầu nối mới mời vào phòng này, và chỉ mời những người trong cuộc trò chuyện Teams được kết nối với phòng.',
			encrypted:
				'Phòng này hiện được mã hóa đầu cuối: cầu nối không còn đọc được tin nhắn của phòng và không còn chuyển tiếp cuộc trò chuyện này với Microsoft Teams theo bất kỳ chiều nào.',
			unbridged:
				'Cầu nối giữa Twake Chat và Microsoft Teams đã bị xóa: phòng này không còn được kết nối với cuộc trò chuyện Teams của nó. Những gì được viết tại đây không còn đến Teams, và tin nhắn từ Teams không còn đến đây. Phòng và lịch sử của phòng vẫn ở lại đây; những người từ Teams và bot của cầu nối rời khỏi phòng.',
			closed:
				'Phòng này không còn được kết nối với cuộc trò chuyện Microsoft Teams của nó: không còn ai từ Twake Chat tham gia cuộc trò chuyện đó thông qua một liên kết với Teams. Những gì được viết tại đây không còn đến Teams, và tin nhắn từ Teams không còn đến đây. Những người từ Teams và bot của cầu nối rời khỏi phòng, cũng như những người có liên kết đã chấm dứt. Để tiếp tục cuộc trò chuyện này trong Twake Chat, vui lòng liên kết lại tài khoản Teams của bạn bằng cách gửi “link” cho bot của cầu nối: cuộc trò chuyện sẽ mở trong một phòng mới.',
			closedAfterRemoval:
				'Phòng này không còn được kết nối với cuộc trò chuyện Microsoft Teams của nó: không còn ai từ Twake Chat là thành viên của cuộc trò chuyện đó trong Teams. Những gì được viết tại đây không còn đến Teams, và tin nhắn từ Teams không còn đến đây. Những người từ Teams và bot của cầu nối rời khỏi phòng; phòng và lịch sử của phòng vẫn ở lại đây. Để tiếp tục cuộc trò chuyện này, vui lòng nhờ một người trong cuộc trò chuyện Teams thêm lại bạn: cuộc trò chuyện sẽ mở trong một phòng mới với tin nhắn tiếp theo. Bạn cũng có thể bắt đầu cuộc trò chuyện khác bằng cách gửi “chat <email>” cho bot của cầu nối.'
		}
	}
};
