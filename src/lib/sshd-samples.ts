// /ssh 의 sshd_config 탭 예시. tests/fixtures/sshd 의 상황을 줄인 것 (계정·주소는 시험용)
export const SSHD_SAMPLES: { id: string; label: string; text: string; user: string; groups: string; addr: string }[] = [
	{
		id: 'cloudinit',
		label: 'cloud-init 이 이김',
		user: 'deploy',
		groups: 'deploy',
		addr: '203.0.113.7',
		text: `==> /etc/ssh/sshd_config <==
# Ubuntu 24.04 기본 설정 (주석 줄 줄임)
Include /etc/ssh/sshd_config.d/*.conf

#Port 22
#PermitRootLogin prohibit-password
KbdInteractiveAuthentication no
UsePAM yes
X11Forwarding yes
PrintMotd no
AcceptEnv LANG LC_*
Subsystem	sftp	/usr/lib/openssh/sftp-server

# 관리자 추가
PasswordAuthentication no
PermitRootLogin no

==> /etc/ssh/sshd_config.d/50-cloud-init.conf <==
PasswordAuthentication yes`
	},
	{
		id: 'match',
		label: 'Match·SFTP 전용·덧붙인 줄',
		user: 'deploy',
		groups: 'deploy ops',
		addr: '10.1.2.3',
		text: `==> /etc/ssh/sshd_config <==
Include /etc/ssh/sshd_config.d/*.conf
Port 22
PermitRootLogin prohibit-password
PasswordAuthentication no
KbdInteractiveAuthentication no
UsePAM yes
AllowTcpForwarding no
X11Forwarding no
AllowGroups ops sftponly root
Subsystem sftp internal-sftp

Match Group sftponly
    ChrootDirectory /srv/sftp/%u
    ForceCommand internal-sftp
    PermitTTY no

Match User deploy Address 10.0.0.0/8,!10.9.0.0/16
    AllowTcpForwarding local
    PermitOpen db.internal:5432 cache.internal:6379

Match Address 192.168.0.0/16
    PasswordAuthentication yes

# 운영자가 나중에 덧붙임 (들여쓰기를 안 했지만 위 Match 안에 들어간다)
MaxAuthTries 3
ClientAliveInterval 300

==> /etc/ssh/sshd_config.d/10-forwarding.conf <==
GatewayPorts clientspecified
Match User alice
    AllowTcpForwarding yes`
	},
	{
		id: 'weak',
		label: '약한 설정',
		user: 'root',
		groups: 'root',
		addr: '203.0.113.7',
		text: `Protocol 2
UsePrivilegeSeparation sandbox
PermitRootLogin yes
PermitEmptyPasswords yes
PasswordAuthentication no
ChallengeResponseAuthentication yes
UsePAM yes
StrictModes no
X11Forwarding yes
UseDNS yes
Ciphers +aes128-cbc
MACs +hmac-sha1-96
KexAlgorithms +diffie-hellman-group14-sha1
HostKeyAlgorithms +ssh-rsa
MaxAuthTries 20
Subsystem sftp /usr/lib/openssh/sftp-server`
	},
	{
		id: 'broken',
		label: '시작 안 됨 (오타·Match 뒤 Port)',
		user: 'deploy',
		groups: 'deploy',
		addr: '203.0.113.7',
		text: `PermitRootLogn no
PasswordAuthentication no

Match User backup
    ForceCommand /usr/local/bin/backup-only

# 포트를 바꾸려고 맨 아래에 덧붙임
Port 2222`
	},
	{
		id: 'alpine',
		label: 'Alpine 기본 (터널 안 됨)',
		user: 'deploy',
		groups: 'deploy',
		addr: '203.0.113.7',
		text: `Include /etc/ssh/sshd_config.d/*.conf
AuthorizedKeysFile	.ssh/authorized_keys
AllowTcpForwarding no
GatewayPorts no
X11Forwarding no
Subsystem	sftp	internal-sftp`
	}
];

/** 만들기 결과를 읽기 탭에서 확인할 때 옆에 둘 Ubuntu 기본 본문 */
export const UBUNTU_MAIN = SSHD_SAMPLES[0].text.split('==> /etc/ssh/sshd_config.d/')[0].replace(/^==> \/etc\/ssh\/sshd_config <==\n/, '').replace(/\n# 관리자 추가[\s\S]*$/, '\n');
