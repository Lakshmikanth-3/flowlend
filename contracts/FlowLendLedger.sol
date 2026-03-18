// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/**
 * @title FlowLendLedger
 * @notice On-chain immutable credit ledger for AI agent loan history.
 *         All loan events, credit scores, and blacklists are written here.
 *         Anyone can read. Only the FlowLend protocol owner can write.
 */
contract FlowLendLedger {

    address public owner;

    struct AgentRecord {
        uint256 loansIssued;
        uint256 loansRepaidOnTime;
        uint256 loansRepaidLate;
        uint256 loansDefaulted;
        uint256 blacklistedUntil;
        bool exists;
    }

    struct LoanEvent {
        string agentDid;
        string eventType;
        string loanId;
        uint256 amount;
        uint256 timestamp;
    }

    mapping(string => AgentRecord) private agentRecords;
    LoanEvent[] public loanEvents;

    event CreditEventLogged(
        string indexed agentDid,
        string eventType,
        string loanId,
        uint256 amount,
        uint256 timestamp
    );

    modifier onlyOwner() {
        require(msg.sender == owner, "FlowLend: caller is not owner");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    function logCreditEvent(
        string calldata agentDid,
        string calldata eventType,
        string calldata loanId,
        uint256 amount
    ) external onlyOwner {
        AgentRecord storage rec = agentRecords[agentDid];
        rec.exists = true;

        bytes32 evtHash = keccak256(bytes(eventType));

        if (evtHash == keccak256("LOAN_ISSUED")) {
            rec.loansIssued += 1;
        } else if (evtHash == keccak256("REPAID_ON_TIME")) {
            rec.loansRepaidOnTime += 1;
        } else if (evtHash == keccak256("REPAID_LATE")) {
            rec.loansRepaidLate += 1;
        } else if (evtHash == keccak256("DEFAULT")) {
            rec.loansDefaulted += 1;
        }

        loanEvents.push(LoanEvent({
            agentDid: agentDid,
            eventType: eventType,
            loanId: loanId,
            amount: amount,
            timestamp: block.timestamp
        }));

        emit CreditEventLogged(agentDid, eventType, loanId, amount, block.timestamp);
    }

    function getAgentScore(string calldata agentDid)
        external
        view
        returns (
            uint256 issued,
            uint256 repaidOnTime,
            uint256 repaidLate,
            uint256 defaulted,
            bool blacklisted
        )
    {
        AgentRecord storage rec = agentRecords[agentDid];
        return (
            rec.loansIssued,
            rec.loansRepaidOnTime,
            rec.loansRepaidLate,
            rec.loansDefaulted,
            rec.blacklistedUntil > block.timestamp
        );
    }

    function blacklistAgent(string calldata agentDid, uint256 durationSeconds)
        external
        onlyOwner
    {
        agentRecords[agentDid].blacklistedUntil = block.timestamp + durationSeconds;
        agentRecords[agentDid].exists = true;
        emit CreditEventLogged(agentDid, "BLACKLISTED", "", 0, block.timestamp);
    }

    function isBlacklisted(string calldata agentDid)
        external
        view
        returns (bool)
    {
        return agentRecords[agentDid].blacklistedUntil > block.timestamp;
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "FlowLend: zero address");
        owner = newOwner;
    }

    function getLoanEventCount() external view returns (uint256) {
        return loanEvents.length;
    }
}
