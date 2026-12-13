// /ssh 키·config 탭 예시: tests/fixtures/sshkey/make.sh 가 Docker 의 OpenSSH 10·puttygen 으로 만든 시험용 키(어디에도 쓰지 않음)와 설정.
// 페이지가 예시 버튼을 누를 때만 읽는다.
export const KEYS: { id: string; label: string; text: string }[] = [
	{
		"id": "ed25519",
		"label": "OpenSSH 개인키",
		"text": "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW\nQyNTUxOQAAACCg+OB+4lg1IDB7QMgb/Y39J5jpS/rl7bEXBzGHZGo2EAAAAKAp0R5eKdEe\nXgAAAAtzc2gtZWQyNTUxOQAAACCg+OB+4lg1IDB7QMgb/Y39J5jpS/rl7bEXBzGHZGo2EA\nAAAEAoMUdbYNrLRsT/j/xKEshlnFkRBxOdLl4bAd01uTxLnaD44H7iWDUgMHtAyBv9jf0n\nmOlL+uXtsRcHMYdkajYQAAAAGXRlc3RAZXhhbXBsZS50ZXN0LWVkMjU1MTkBAgME\n-----END OPENSSH PRIVATE KEY-----\n"
	},
	{
		"id": "ed25519-enc",
		"label": "암호 걸린 키",
		"text": "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAACmFlczI1Ni1jdHIAAAAGYmNyeXB0AAAAGAAAABAHXMWUVA\nYOZXkOxTqG1TnFAAAAGAAAAAEAAAAzAAAAC3NzaC1lZDI1NTE5AAAAIAbHH9hGeBFwycUa\no/Kmyx2F40UZC+zgZMMOmNSEab54AAAAoNTncTjRVON0f4dE3zTq5x889PeYZXDl3Jcu+2\n3GaOixneZUm596VuSjsCAF7mRHzs/A+VzhutHUOQOyrZj39+VkRJOXvlkttwhmsKKTvjDv\nf1eRjqtTFFwGv44uREegKt9p/RJCZqsnraJvNd/H76poKrZ+rtH8Bj7/JussNBXK8FqExe\nWvQ0kG1y0ooyIxkF6158D3IiMW52qGFjm8gNM=\n-----END OPENSSH PRIVATE KEY-----\n"
	},
	{
		"id": "ppk",
		"label": "PuTTY .ppk",
		"text": "PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\nComment: test@example.test-ed25519\nPublic-Lines: 2\nAAAAC3NzaC1lZDI1NTE5AAAAIKD44H7iWDUgMHtAyBv9jf0nmOlL+uXtsRcHMYdk\najYQ\nPrivate-Lines: 1\nAAAAICgxR1tg2stGxP+P/EoSyGWcWREHE50uXhsB3TW5PEud\nPrivate-MAC: 280b1904d1a9bbc301768974b92360886b0768e2ed4ac99c31675230def5bf1c\n"
	},
	{
		"id": "pem",
		"label": "PEM (PKCS#1)",
		"text": "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAwHnSQidhjeP757K0jUXAF3gahAWN1HDVcmJw1a5MqvNXA0Rv\nBIAgw7F3WIabLIdEqdpxobyUHk4NG/Upi+UXmgySpRdaJRA1rG3ockMHzQVp8ApC\nBVEGxrr8sLHzoWmttMWniLlskjBxjsezLlNiA21OZcibv+j9Tz5gZzjFcYutfsbS\nQYh8Li1EDTCFmJwrI7oPrIFpzVKMJoujxtYbddFzc4kwmNuZ2wftPlIRMiMAkYkb\nBxgzk4y9Tg4balRSOpkcKx8M9P5TLNOywimecxq/w0lymjFvAtWIDvX29z/GFOXj\na17sGP1vGQBKbWCqS/jZDcLYhKkq6XHaD/gFnQIDAQABAoIBAFraZgQyAJtwbRy+\nPvmcXgL1/1YoJP2NUUOP8gD7KFddS8pQCDNQo6ab42DXEPIg26ltYkvc7vGrGAcF\nX1oYhl6B5sqkzjlGgH9m1dzxhQIitxHGVcmaqJ8v7k0dgonDj2oQDne8RuJumXuz\nCgIo+8/wTZw/6DzbJo68O9cddh2U5Md+FBnktBrdglF8NEGFCvNgzWeK9MMXC2kV\nauiQIrQ26shC8NIo2IvXjJeT9BhDfJgWGX4bDF+R+HnWsIuIsgfShP2zds7nSxSd\nr5e1fbEVKNOkTUkKbve/tmKEZshZoeCqHl+j8uAiDxQhVxllEaDx5kbiWW1Gg0qM\nIh+GV0UCgYEA/DojXQSFkHzTOSIXhoGenbOaVuAyLePeZm1OhPRYIfzNJzSMkAw6\njDnYfa+0VhJ2xjC59E8mrkMRqvkfOLMAjlx5I09Bb+Gz++8XRJn0OjoipxmMDmnR\nXCukRAw7UftxDWmTCHFeMj9lzRIVTko3rkMk2We8Hom7Tp/4JXzxuccCgYEAw1rg\nL7NCrKu4KE3tNp7BI1f6cWL8PMOP6l8Jw2MnfoOBP5VLHmjIY4O1HP4Byq4BTwuf\n5NHXTN70q5G5FX4CerNPxb+AhwjtwWx8Xlskn0eI+6rp8mHyhghq0fC/lRjNFtdM\nm2xiCmTX4anVIstD+G8/opfg30W27o8Cndg2JXsCgYAsTDGlxoOGqsWWBSzIjL9E\nxyRWGa32bUzEBHKD2z4XSgTl287MBbnKouYovNEZRMjjae9evv/2HwVdV79p/9Yb\nKpaD4wmFEsi/eHBHtho0l706R7xXU7JXU7rX0KYicdybFG2kT/TRMl04tPJU+6fn\nzRcNr7BUVLA20NWOD/GMRQKBgQCNzF7CAOo6j4Jirv2qEd27G9cLin/wUzsZMdbS\nXhyCtk2Qq3sVHZWmtik2XCFMzrTgfV2YJ8CRaZxLFME1mnuOOK2EqhZO7eo15dr4\nWkvg2XnSwyKA7xussltm+8r0HEZxd+GBR1B6nuwcPrwYP1ac85NLH9b3+ZBo5KFP\nlWroFQKBgFvTwGxo0PWZ3I8MvUXIdblUp67bqclpER+TQEyZfjzbfqKPAUvOpE2o\n/k6bWiN3EUEXEemhj0nRzPJKXio8VTXdP8zdenkjo4Yw+ZRcoQHqm3t58D8GH/Qi\nynWV35uLZp7hAdsoPwrAFfpyydaf/X5SCH8xcOgciQt0BdlHMGFu\n-----END RSA PRIVATE KEY-----\n"
	},
	{
		"id": "crlf",
		"label": "CRLF·끝 줄바꿈 없음",
		"text": "-----BEGIN OPENSSH PRIVATE KEY-----\r\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW\r\nQyNTUxOQAAACCg+OB+4lg1IDB7QMgb/Y39J5jpS/rl7bEXBzGHZGo2EAAAAKAp0R5eKdEe\r\nXgAAAAtzc2gtZWQyNTUxOQAAACCg+OB+4lg1IDB7QMgb/Y39J5jpS/rl7bEXBzGHZGo2EA\r\nAAAEAoMUdbYNrLRsT/j/xKEshlnFkRBxOdLl4bAd01uTxLnaD44H7iWDUgMHtAyBv9jf0n\r\nmOlL+uXtsRcHMYdkajYQAAAAGXRlc3RAZXhhbXBsZS50ZXN0LWVkMjU1MTkBAgME\r\n-----END OPENSSH PRIVATE KEY-----"
	},
	{
		"id": "pair",
		"label": "짝 안 맞는 .pub",
		"text": "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW\nQyNTUxOQAAACCg+OB+4lg1IDB7QMgb/Y39J5jpS/rl7bEXBzGHZGo2EAAAAKAp0R5eKdEe\nXgAAAAtzc2gtZWQyNTUxOQAAACCg+OB+4lg1IDB7QMgb/Y39J5jpS/rl7bEXBzGHZGo2EA\nAAAEAoMUdbYNrLRsT/j/xKEshlnFkRBxOdLl4bAd01uTxLnaD44H7iWDUgMHtAyBv9jf0n\nmOlL+uXtsRcHMYdkajYQAAAAGXRlc3RAZXhhbXBsZS50ZXN0LWVkMjU1MTkBAgME\n-----END OPENSSH PRIVATE KEY-----\nssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQCmeSEL4RwvOyJuGfLqKlRZ2WH9J0cfdHcudeMDpo6LUGTVWllO7yL6xsN/togR/z4LSIRDlhtHogENks06B1uw4fDSQFOABjs+EuHkNIPiCA8sOKft7KJPH5Id6IPId7xRbjMlYRNuWcB6GRx3zXE5k9ODjSDXLOuT8LF+EzPtjVoxk4nT4n1Y892YndmFwAQsFsJzrU6QjqmrDB5YWkMNKRokmTPQhu9HUFH1rm4uMonEi1RCEfRDVKtNRm1Dv1ih0U/mmEkeOPloH6zV8pqnRJJDZ52kK5DZsHdZ0V5oOcXelaa23QgsxOylQzneDuny6CKTbpJ6+yFqLieNT8LR test@example.test-rsa2048\n"
	},
	{
		"id": "pub",
		"label": "공개키",
		"text": "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKD44H7iWDUgMHtAyBv9jf0nmOlL+uXtsRcHMYdkajYQ test@example.test-ed25519\nssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAAAgQDtyEpv/XQ54wSfb6ZjzpAqDOMyKrwhQ4+VPkFC+PH5QNQiIXc1v3KxseVfEMtuouNTKxGclm+2kaFoB1ZRmc+sHm7S3fNfVFXdbIPekTY5WjLbqShA8Q7g7SoZm/Wm5v3De1LpbNS6AEk2cY90bNjnVTdWLAGaTqZLdDhFolZGMQ== test@example.test-rsa1024\n"
	},
	{
		"id": "rfc4716",
		"label": "SSH2 공개키 (PuTTY)",
		"text": "---- BEGIN SSH2 PUBLIC KEY ----\nComment: \"test@example.test-ed25519\"\nAAAAC3NzaC1lZDI1NTE5AAAAIKD44H7iWDUgMHtAyBv9jf0nmOlL+uXtsRcHMYdk\najYQ\n---- END SSH2 PUBLIC KEY ----\n"
	},
	{
		"id": "authorized_keys",
		"label": "authorized_keys",
		"text": "# 운영 서버 배포 키\nssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKD44H7iWDUgMHtAyBv9jf0nmOlL+uXtsRcHMYdkajYQ test@example.test-ed25519\nfrom=\"203.0.113.0/24,!203.0.113.9\",no-port-forwarding,no-agent-forwarding ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAACAQCTbsOpoeL0rBDKx+fgYiiw6fXaxluKqN5+6yA6BXx/k77R5UpXkYHM1pdlP1/XANL/KIChxtcTJtVwNuA9kHzVWvklMFnAMXUWOBS3tt8my84O4fnqhoZ5qCjTvOItxRdLDtelFpCQntCbkER24S/Jr8ocicCR8RHIp+/RK/qzKmXZXq/2X1Wto4lwrW9q3JANnX0atqlVlbHLhtuyA3rynBbX/bX6minO3X7HiG7q1K5aSsjq5rmZJfkmWUOnlW+PPgvg6vL2tdBnV/DY4359S3lyPEXkza4zyzZoQbvWLHLGvPKyjw4OAuZ66O4+/7AnXycW3iBRYEqeQ8SWwyOsoY1pHe5zur/K58lfdz5dyIfuUtAaEoxdFiOa8/APzxhsTHh3CSzjlcfr8fcYH5Bbg5GEdZwfAKfYhF5Rmpq8/92mzCEmhXKu8q2LXR0kSb2E+UP7/AlvvTRKLJlSegzPJTFi5MFCUR9F3wd7UrYEQot0NtnHkv9DDU84ZdQMg+RoSjJyIl0b5VggQzxBECZjYS5XABPgUs9kz6RK4FHJEzQiMcLsASyRYxjHI5qlH88up06+A/Ki6m97KAsUuH8cq1QWAkvzyr8mq9wR8lAhnnRfsftv8aqjKQJ0LaSH7/7jAYy7qplTdwUpWJ09ilIsc92Db9Obw2BrgxHhsZisrw== test@example.test-rsa4096\ncommand=\"/usr/local/bin/backup-only\",restrict ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBJp9qsPHrP2bV3JtM3NluvBH5GQfYu9m1DQh2AiFXvYtBYOTcERi7yi0mhhwha9VQkM9/jBEIaFZKUpZS62R7zI= test@example.test-ecdsa256\nrestrict,pty,expiry-time=\"20271231\" ecdsa-sha2-nistp384 AAAAE2VjZHNhLXNoYTItbmlzdHAzODQAAAAIbmlzdHAzODQAAABhBFfRD3YDTjU2np8l/0E7QB3NW0SeFxUXG9IUS6vPeVYl0XVsY+YTLwGhfs9Hmb1dGSl7DFr3IyiJDguIAke+xDz1RGN50iPQTeG+IVF1xxY5RnehzlcJS4mH5UcVq5jIUQ== test@example.test-ecdsa384\nssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAAAgQDtyEpv/XQ54wSfb6ZjzpAqDOMyKrwhQ4+VPkFC+PH5QNQiIXc1v3KxseVfEMtuouNTKxGclm+2kaFoB1ZRmc+sHm7S3fNfVFXdbIPekTY5WjLbqShA8Q7g7SoZm/Wm5v3De1LpbNS6AEk2cY90bNjnVTdWLAGaTqZLdDhFolZGMQ== test@example.test-rsa1024\nssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKD44H7iWDUgMHtAyBv9jf0nmOlL+uXtsRcHMYdkajYQ test@example.test-ed25519\nssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBROKEN-base64 broken@example.test\n"
	},
	{
		"id": "known_hosts",
		"label": "known_hosts (해시)",
		"text": "|1|lP9AvmqAmMGYY/aQA9WYU0vdpP4=|htR88Je4lj9IVilfdbo6z2PQKic= ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKD44H7iWDUgMHtAyBv9jf0nmOlL+uXtsRcHMYdkajYQ\n|1|JN00Ks1uA+KB1mxzqS/9SY7xZnk=|nqpzvDWJGU3hrcgnDVMI4+/CwGo= ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKD44H7iWDUgMHtAyBv9jf0nmOlL+uXtsRcHMYdkajYQ\n|1|lXqYocxif9OjiMEuU/2Ab25CJaM=|ySflFDS50g+YeDxMOP3r4d+/UxY= ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBJp9qsPHrP2bV3JtM3NluvBH5GQfYu9m1DQh2AiFXvYtBYOTcERi7yi0mhhwha9VQkM9/jBEIaFZKUpZS62R7zI=\n@cert-authority *.corp.example.test ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQCmeSEL4RwvOyJuGfLqKlRZ2WH9J0cfdHcudeMDpo6LUGTVWllO7yL6xsN/togR/z4LSIRDlhtHogENks06B1uw4fDSQFOABjs+EuHkNIPiCA8sOKft7KJPH5Id6IPId7xRbjMlYRNuWcB6GRx3zXE5k9ODjSDXLOuT8LF+EzPtjVoxk4nT4n1Y892YndmFwAQsFsJzrU6QjqmrDB5YWkMNKRokmTPQhu9HUFH1rm4uMonEi1RCEfRDVKtNRm1Dv1ih0U/mmEkeOPloH6zV8pqnRJJDZ52kK5DZsHdZ0V5oOcXelaa23QgsxOylQzneDuny6CKTbpJ6+yFqLieNT8LR\n@revoked old.example.test ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAAAgQDtyEpv/XQ54wSfb6ZjzpAqDOMyKrwhQ4+VPkFC+PH5QNQiIXc1v3KxseVfEMtuouNTKxGclm+2kaFoB1ZRmc+sHm7S3fNfVFXdbIPekTY5WjLbqShA8Q7g7SoZm/Wm5v3De1LpbNS6AEk2cY90bNjnVTdWLAGaTqZLdDhFolZGMQ==\n"
	}
];
export const CONFIG = "# 시험용 ~/.ssh/config\nHost bastion\n    HostName bastion.example.test\n    User ops\n    Port 2222\n    IdentityFile ~/.ssh/id_ed25519\n\nHost app-* !app-legacy\n    User deploy\n    ProxyJump bastion\n    IdentitiesOnly yes\n    IdentityFile ~/.ssh/deploy_ed25519\n\nHost app-legacy\n    HostName 192.0.2.50\n    User root\n    HostKeyAlgorithms +ssh-rsa\n    PubkeyAcceptedAlgorithms +ssh-rsa\n\nHost git.example.test\n    User git\n    IdentityFile ~/.ssh/github_ed25519\n    StrictHostKeyChecking accept-new\n\nMatch host db-*.example.test\n    User dba\n    LocalForward 15432 localhost:5432\n\nHost *\n    User nobody\n    ServerAliveInterval 30\n    ForwardAgent yes\n    IdentityFile ~/.ssh/id_rsa\n    ControlMaster auto\n    ControlPath ~/.ssh/cm-%r@%h:%p\n    ControlPersist 10m\n";
